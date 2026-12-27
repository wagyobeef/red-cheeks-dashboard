import { app } from 'electron'
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { UserFacingError, logSafe } from './errors'

export type ChromeCookie = {
  name: string
  value: string
  expires?: number
  httpOnly?: boolean
  secure?: boolean
  sameSite?: 'Strict' | 'Lax' | 'None'
  path?: string
  domain?: string
}

export type SignedInSite = {
  id: string
  host: string
  domain: string
  extraHosts?: string[]
}

function cookieHosts(site: SignedInSite): string[] {
  return [site.host, ...(site.extraHosts ?? [])]
}

export const fanaticsChromeSite: SignedInSite = {
  id: 'fanatics',
  host: 'https://www.fanaticscollect.com',
  domain: '.fanaticscollect.com'
}

type ChromeRuntime = {
  tail: Promise<void>
  debugPort: number | null
  reuseBlankTab: boolean
}

const runtimes = new Map<string, ChromeRuntime>()

function runtimeFor(site: SignedInSite): ChromeRuntime {
  const existing = runtimes.get(site.id)
  if (existing) return existing
  const created: ChromeRuntime = { tail: Promise.resolve(), debugPort: null, reuseBlankTab: false }
  runtimes.set(site.id, created)
  return created
}

function enqueue<T>(site: SignedInSite, task: () => Promise<T>): Promise<T> {
  const runtime = runtimeFor(site)
  const run = runtime.tail.then(task, task)
  runtime.tail = run.then(
    () => undefined,
    () => undefined
  )
  return run
}

function profileDir(site: SignedInSite): string {
  const name = site.id === 'fanatics' ? 'fanatics-chrome' : `${site.id}-chrome`
  return path.join(app.getPath('userData'), name)
}

function portFile(site: SignedInSite): string {
  const name = site.id === 'fanatics' ? 'fanatics-chrome.port' : `${site.id}-chrome.port`
  return path.join(app.getPath('userData'), name)
}

function chromeBinary(): string | null {
  const home = app.getPath('home')
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    path.join(home, 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
  ]
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? null
}

function readPort(site: SignedInSite): number | null {
  try {
    const port = Number(fs.readFileSync(portFile(site), 'utf8').trim())
    return Number.isInteger(port) && port > 0 && port < 65536 ? port : null
  } catch {
    return null
  }
}

function writePort(site: SignedInSite, port: number): void {
  const file = portFile(site)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, String(port), { encoding: 'utf8', mode: 0o600 })
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      server.close(() => resolve(port))
    })
  })
}

async function isDebuggableChrome(port: number): Promise<boolean> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(400) })
    if (!response.ok) return false
    const body = (await response.json()) as { Browser?: unknown }
    return typeof body.Browser === 'string' && body.Browser.startsWith('Chrome/')
  } catch {
    return false
  }
}

async function waitForChrome(port: number): Promise<boolean> {
  const deadline = Date.now() + 8_000
  while (Date.now() < deadline) {
    if (await isDebuggableChrome(port)) return true
    await delay(200)
  }
  return false
}

/** Find a live --remote-debugging-port for this profile (port file can go missing after handoff). */
function discoverProfilePort(site: SignedInSite): number | null {
  const dir = profileDir(site)
  try {
    const output = execFileSync('/bin/ps', ['-ax', '-o', 'command='], {
      encoding: 'utf8',
      maxBuffer: 8 * 1024 * 1024
    })
    for (const line of output.split('\n')) {
      if (!line.includes(dir) || !line.includes('--remote-debugging-port=')) continue
      const match = line.match(/--remote-debugging-port=(\d+)/)
      if (!match) continue
      const port = Number(match[1])
      if (Number.isInteger(port) && port > 0 && port < 65536) return port
    }
  } catch (error) {
    logSafe(error)
  }
  return null
}

async function adoptChrome(site: SignedInSite, port: number, reuseBlankTab: boolean): Promise<number> {
  const runtime = runtimeFor(site)
  runtime.debugPort = port
  runtime.reuseBlankTab = reuseBlankTab
  writePort(site, port)
  return port
}

async function ensureChrome(site: SignedInSite): Promise<number> {
  const runtime = runtimeFor(site)
  const known = [runtime.debugPort, readPort(site), discoverProfilePort(site)]
  for (const candidate of known) {
    if (candidate !== null && (await isDebuggableChrome(candidate))) {
      return adoptChrome(site, candidate, false)
    }
  }

  const binary = chromeBinary()
  if (!binary) throw new UserFacingError('Google Chrome is needed to open this listing.')
  const port = await freePort()
  fs.mkdirSync(profileDir(site), { recursive: true })
  const child = spawn(
    binary,
    [
      `--user-data-dir=${profileDir(site)}`,
      '--remote-debugging-address=127.0.0.1',
      `--remote-debugging-port=${port}`,
      '--remote-allow-origins=*',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-sync',
      'about:blank'
    ],
    { detached: true, stdio: 'ignore' }
  )
  child.unref()
  if (await waitForChrome(port)) return adoptChrome(site, port, true)

  // macOS reuses the profile singleton and ignores the new debugging port.
  const recovered = discoverProfilePort(site)
  if (recovered !== null && (await isDebuggableChrome(recovered))) {
    return adoptChrome(site, recovered, false)
  }
  throw new UserFacingError('Google Chrome could not be opened.')
}

type CdpMessage = { id?: number; result?: Record<string, unknown>; error?: { message?: string } }

let nextCommand = 0

function connect(url: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url)
    const timer = setTimeout(() => {
      socket.close()
      reject(new Error('Chrome did not accept a connection.'))
    }, 5_000)
    socket.addEventListener('open', () => {
      clearTimeout(timer)
      resolve(socket)
    })
    socket.addEventListener('error', () => {
      clearTimeout(timer)
      reject(new Error('Chrome did not accept a connection.'))
    })
  })
}

function command(socket: WebSocket, method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  const id = ++nextCommand
  const result = new Promise<Record<string, unknown>>((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.removeEventListener('message', onMessage)
      reject(new Error('Chrome did not finish opening the listing.'))
    }, 8_000)
    const onMessage = (event: MessageEvent): void => {
      let message: CdpMessage
      try {
        message = JSON.parse(String(event.data)) as CdpMessage
      } catch {
        return
      }
      if (message.id !== id) return
      clearTimeout(timer)
      socket.removeEventListener('message', onMessage)
      if (message.error) reject(new Error(message.error.message ?? 'Chrome could not open the listing.'))
      else resolve(message.result ?? {})
    }
    socket.addEventListener('message', onMessage)
  })
  socket.send(JSON.stringify({ id, method, params }))
  return result
}

type ChromePage = { type?: string; url?: string; webSocketDebuggerUrl?: string }

async function listPages(port: number): Promise<ChromePage[]> {
  const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2_000) })
  return (await response.json()) as ChromePage[]
}

async function listingSocket(site: SignedInSite, port: number): Promise<string> {
  const runtime = runtimeFor(site)
  runtime.reuseBlankTab = false
  // Always reuse a visible about:blank tab — spawning Chrome leaves one in front.
  const blank = (await listPages(port)).find(
    (page) => page.type === 'page' && page.url === 'about:blank' && page.webSocketDebuggerUrl
  )
  if (blank?.webSocketDebuggerUrl) return blank.webSocketDebuggerUrl

  const created = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, {
    method: 'PUT',
    signal: AbortSignal.timeout(2_000)
  })
  if (!created.ok) throw new Error('Chrome could not open a tab.')
  const page = (await created.json()) as { webSocketDebuggerUrl?: string }
  if (!page.webSocketDebuggerUrl) throw new Error('Chrome could not open a tab.')
  return page.webSocketDebuggerUrl
}

function cookieParams(site: SignedInSite, cookie: ChromeCookie, host: string, hostOnly = false): Record<string, unknown> {
  return {
    name: cookie.name,
    value: cookie.value,
    url: host,
    path: cookie.path ?? '/',
    secure: cookie.secure ?? true,
    httpOnly: cookie.httpOnly ?? false,
    sameSite: cookie.sameSite ?? 'Lax',
    ...(!hostOnly && cookie.domain ? { domain: cookie.domain } : {}),
    ...(!hostOnly && !cookie.domain && site.domain ? { domain: site.domain } : {}),
    ...(cookie.expires ? { expires: cookie.expires } : {})
  }
}

async function deleteCookie(socket: WebSocket, site: SignedInSite, name: string, path = '/'): Promise<void> {
  for (const host of cookieHosts(site)) {
    for (const domain of [site.domain, undefined]) {
      try {
        await command(socket, 'Network.deleteCookies', {
          name,
          url: host,
          ...(domain ? { domain } : {}),
          path
        })
      } catch (error) {
        logSafe(error)
      }
    }
  }
}

async function writeCookie(socket: WebSocket, site: SignedInSite, cookie: ChromeCookie): Promise<void> {
  for (const host of cookieHosts(site)) {
    for (const domain of [cookie.domain, site.domain, undefined]) {
      try {
        await command(socket, 'Network.deleteCookies', {
          name: cookie.name,
          url: host,
          ...(domain ? { domain } : {}),
          path: cookie.path ?? '/'
        })
      } catch (error) {
        logSafe(error)
      }
    }
  }

  // Prefer Network.setCookie — Storage.* cookie APIs fail on some Chrome profiles
  // ("Browser context management is not supported").
  let kept = false
  for (const host of cookieHosts(site)) {
    for (const params of [cookieParams(site, cookie, host), cookieParams(site, cookie, host, true)]) {
      const set = await command(socket, 'Network.setCookie', params)
      if (set.success !== false) kept = true
    }
  }
  if (!kept) throw new Error('Chrome did not keep the saved session.')
}

async function applyCookies(
  socket: WebSocket,
  cookieSite: SignedInSite,
  cookies: ChromeCookie[],
  clearCookies: string[]
): Promise<void> {
  for (const name of clearCookies) await deleteCookie(socket, cookieSite, name)
  for (const cookie of cookies) await writeCookie(socket, cookieSite, cookie)
}

function activateProfileChrome(site: SignedInSite): void {
  try {
    const dir = profileDir(site)
    const output = execFileSync('/bin/ps', ['-ax', '-o', 'pid=,command='], {
      encoding: 'utf8',
      maxBuffer: 8 * 1024 * 1024
    })
    for (const line of output.split('\n')) {
      if (!line.includes(dir) || line.includes('--type=')) continue
      const pid = Number(line.trim().split(/\s+/)[0])
      if (!Number.isInteger(pid) || pid <= 0) continue
      spawn(
        'osascript',
        ['-e', `tell application "System Events" to set frontmost of first process whose unix id is ${pid} to true`],
        { detached: true, stdio: 'ignore' }
      ).unref()
      return
    }
  } catch (error) {
    logSafe(error)
  }
}

async function showOnSocket(
  site: SignedInSite,
  socketUrl: string,
  url: string,
  cookies: ChromeCookie[],
  cookieSite: SignedInSite,
  clearCookies: string[]
): Promise<string> {
  const socket = await connect(socketUrl)
  try {
    await command(socket, 'Network.enable')
    await command(socket, 'Page.enable')
    await applyCookies(socket, cookieSite, cookies, clearCookies)
    await command(socket, 'Page.navigate', { url })
    await command(socket, 'Page.bringToFront')
    try {
      const window = await command(socket, 'Browser.getWindowForTarget')
      const windowId = window.windowId
      if (typeof windowId === 'number') {
        await command(socket, 'Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } })
      }
    } catch (error) {
      logSafe(error)
    }
  } finally {
    socket.close()
  }
  activateProfileChrome(site)
  return socketUrl
}

async function showListing(
  site: SignedInSite,
  port: number,
  url: string,
  cookies: ChromeCookie[],
  cookieSite: SignedInSite = site,
  clearCookies: string[] = []
): Promise<string> {
  return showOnSocket(site, await listingSocket(site, port), url, cookies, cookieSite, clearCookies)
}

async function openNow(
  site: SignedInSite,
  url: string,
  cookies: ChromeCookie[],
  cookieSite: SignedInSite,
  clearCookies: string[]
): Promise<void> {
  try {
    await showListing(site, await ensureChrome(site), url, cookies, cookieSite, clearCookies)
  } catch (error) {
    if (error instanceof UserFacingError) throw error
    logSafe(error)
    throw new UserFacingError('That listing could not be opened in Chrome.')
  }
}

async function closeNow(site: SignedInSite): Promise<void> {
  const runtime = runtimeFor(site)
  const port = runtime.debugPort ?? readPort(site)
  runtime.debugPort = null
  runtime.reuseBlankTab = false
  if (port !== null && (await isDebuggableChrome(port))) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1_000) })
      const body = (await response.json()) as { webSocketDebuggerUrl?: string }
      if (body.webSocketDebuggerUrl) {
        const socket = await connect(body.webSocketDebuggerUrl)
        try {
          await command(socket, 'Browser.close')
        } finally {
          socket.close()
        }
      }
    } catch (error) {
      logSafe(error)
    }
    const deadline = Date.now() + 3_000
    while (Date.now() < deadline && (await isDebuggableChrome(port))) await delay(200)
  }
  try {
    fs.rmSync(portFile(site), { force: true })
    fs.rmSync(profileDir(site), { recursive: true, force: true })
  } catch (error) {
    logSafe(error)
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function pageSocketFor(port: number, preferredUrl: string | null): Promise<{ socket: string; url: string }> {
  const pages = (await listPages(port)).filter((page) => page.type === 'page' && page.webSocketDebuggerUrl)
  const host = preferredUrl ? new URL(preferredUrl).hostname : null
  const preferred = preferredUrl
    ? pages.find((page) => page.url === preferredUrl) ??
      pages.find((page) => typeof page.url === 'string' && page.url.startsWith(preferredUrl)) ??
      [...pages].reverse().find((page) => typeof page.url === 'string' && host !== null && page.url.includes(host))
    : null
  const page = preferred ?? [...pages].reverse().find((page) => page.url && page.url !== 'about:blank') ?? pages[pages.length - 1]
  if (!page?.webSocketDebuggerUrl) throw new Error('Chrome could not find the open page.')
  return { socket: page.webSocketDebuggerUrl, url: page.url ?? '' }
}

export type ChromePageApi = {
  open: (url: string, cookies?: ChromeCookie[]) => Promise<void>
  evaluate: (expression: string) => Promise<unknown>
  currentUrl: () => Promise<string>
}

export type ChromeOpenOptions = {
  cookieSite?: SignedInSite
  clearCookies?: string[]
}

export function withSignedInChrome<T>(
  site: SignedInSite,
  task: (page: ChromePageApi) => Promise<T>,
  options: ChromeOpenOptions = {}
): Promise<T> {
  return enqueue(site, async () => {
    const port = await ensureChrome(site)
    const cookieSite = options.cookieSite ?? site
    let activeUrl: string | null = null
    let tabSocket: string | null = null
    const api: ChromePageApi = {
      open: async (url, cookies = []) => {
        if (tabSocket) {
          try {
            tabSocket = await showOnSocket(site, tabSocket, url, cookies, cookieSite, options.clearCookies ?? [])
          } catch (error) {
            logSafe(error)
            tabSocket = null
          }
        }
        if (!tabSocket) tabSocket = await showListing(site, port, url, cookies, cookieSite, options.clearCookies ?? [])
        activeUrl = url
        const deadline = Date.now() + 8_000
        while (Date.now() < deadline) {
          const pages = await listPages(port)
          if (pages.some((page) => page.url === url || (typeof page.url === 'string' && page.url.startsWith(url)))) break
          await delay(150)
        }
      },
      evaluate: async (expression) => {
        const socketUrl = tabSocket ?? (await pageSocketFor(port, activeUrl)).socket
        tabSocket = socketUrl
        const socket = await connect(socketUrl)
        try {
          const result = await command(socket, 'Runtime.evaluate', {
            expression,
            awaitPromise: true,
            returnByValue: true
          })
          const value = result.result
          if (typeof value === 'object' && value !== null && 'value' in value) return (value as { value: unknown }).value
          return null
        } finally {
          socket.close()
        }
      },
      currentUrl: async () => {
        if (tabSocket) {
          const pages = await listPages(port)
          const page = pages.find((entry) => entry.webSocketDebuggerUrl === tabSocket)
          if (page?.url) {
            activeUrl = page.url
            return page.url
          }
        }
        const target = await pageSocketFor(port, activeUrl)
        return target.url
      }
    }
    try {
      return await task(api)
    } catch (error) {
      if (error instanceof UserFacingError) throw error
      logSafe(error)
      throw new UserFacingError('That listing could not be opened in Chrome.')
    }
  })
}

export function openSignedInChrome(
  url: string,
  cookies: ChromeCookie[],
  site: SignedInSite = fanaticsChromeSite,
  options: ChromeOpenOptions = {}
): Promise<void> {
  return enqueue(site, () => openNow(site, url, cookies, options.cookieSite ?? site, options.clearCookies ?? []))
}

export function focusSignedInChrome(site: SignedInSite, url: string): Promise<void> {
  return enqueue(site, async () => {
    try {
      const port = await ensureChrome(site)
      const target = await pageSocketFor(port, url)
      const socket = await connect(target.socket)
      try {
        await command(socket, 'Page.bringToFront')
        try {
          const window = await command(socket, 'Browser.getWindowForTarget')
          const windowId = window.windowId
          if (typeof windowId === 'number') {
            await command(socket, 'Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } })
          }
        } catch (error) {
          logSafe(error)
        }
      } finally {
        socket.close()
      }
      activateProfileChrome(site)
    } catch (error) {
      if (error instanceof UserFacingError) throw error
      logSafe(error)
      throw new UserFacingError('That listing could not be opened in Chrome.')
    }
  })
}

export function clearChromeCookies(profile: SignedInSite, cookieSite: SignedInSite, names: string[]): Promise<void> {
  return enqueue(profile, async () => {
    const known = [runtimeFor(profile).debugPort, readPort(profile), discoverProfilePort(profile)]
    let port: number | null = null
    for (const candidate of known) {
      if (candidate !== null && (await isDebuggableChrome(candidate))) {
        port = candidate
        break
      }
    }
    if (port === null || names.length === 0) return
    try {
      const pages = (await listPages(port)).filter((page) => page.type === 'page' && page.webSocketDebuggerUrl)
      const page = pages.find((entry) => entry.url && entry.url !== 'about:blank') ?? pages[0]
      if (!page?.webSocketDebuggerUrl) return
      const socket = await connect(page.webSocketDebuggerUrl)
      try {
        await command(socket, 'Network.enable')
        for (const name of names) await deleteCookie(socket, cookieSite, name)
      } finally {
        socket.close()
      }
    } catch (error) {
      logSafe(error)
    }
  })
}

export function closeSignedInChrome(site: SignedInSite = fanaticsChromeSite): Promise<void> {
  return enqueue(site, () => closeNow(site))
}
