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

function enqueue(site: SignedInSite, task: () => Promise<void>): Promise<void> {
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

function cookieParams(site: SignedInSite, cookie: ChromeCookie): Record<string, unknown> {
  return {
    name: cookie.name,
    value: cookie.value,
    url: site.host,
    path: cookie.path ?? '/',
    secure: cookie.secure ?? true,
    httpOnly: cookie.httpOnly ?? false,
    sameSite: cookie.sameSite ?? 'Lax',
    ...(cookie.domain ? { domain: cookie.domain } : {}),
    ...(cookie.expires ? { expires: cookie.expires } : {})
  }
}

async function browserDebuggerUrl(port: number): Promise<string> {
  const response = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(2_000) })
  const body = (await response.json()) as { webSocketDebuggerUrl?: string }
  if (!body.webSocketDebuggerUrl) throw new Error('Chrome did not accept a connection.')
  return body.webSocketDebuggerUrl
}

async function injectCookies(port: number, site: SignedInSite, cookies: ChromeCookie[]): Promise<void> {
  const socket = await connect(await browserDebuggerUrl(port))
  try {
    // Dedicated profiles only — wipe stale/conflicting cookies so host-only tokens win.
    await command(socket, 'Storage.clearCookies')
    await command(socket, 'Storage.setCookies', { cookies: cookies.map((cookie) => cookieParams(site, cookie)) })
    const jar = await command(socket, 'Storage.getCookies')
    const names = new Set(
      ((jar.cookies as { name?: string; value?: string }[] | undefined) ?? [])
        .filter((cookie) => cookie.value)
        .map((cookie) => cookie.name)
    )
    for (const cookie of cookies) {
      if (!names.has(cookie.name)) throw new Error('Chrome did not keep the saved session.')
    }
  } finally {
    socket.close()
  }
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

async function showListing(site: SignedInSite, port: number, url: string, cookies: ChromeCookie[]): Promise<void> {
  await injectCookies(port, site, cookies)
  const socket = await connect(await listingSocket(site, port))
  try {
    await command(socket, 'Page.enable')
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
}

async function openNow(site: SignedInSite, url: string, cookies: ChromeCookie[]): Promise<void> {
  try {
    await showListing(site, await ensureChrome(site), url, cookies)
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

export function openSignedInChrome(
  url: string,
  cookies: ChromeCookie[],
  site: SignedInSite = fanaticsChromeSite
): Promise<void> {
  return enqueue(site, () => openNow(site, url, cookies))
}

export function closeSignedInChrome(site: SignedInSite = fanaticsChromeSite): Promise<void> {
  return enqueue(site, () => closeNow(site))
}
