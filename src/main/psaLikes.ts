import { app } from 'electron'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { parseEbayWatchCount } from '../shared/ebayWatchCount'
import { logSafe } from './errors'
import { readPsaLikes, savePsaLike } from './psaStore'

const FAST_INTERVAL_MS = 15_000
const SLOW_INTERVAL_MS = 30_000
const BLOCKED_INTERVAL_MS = 5 * 60_000
const BURST = 5

type ListedTarget = { id: string; ebayItemId: string }

let queue: ListedTarget[] = []
let timer: NodeJS.Timeout | null = null
let scheduled = false
let running = false
let onUpdated: (() => void) | null = null
let chromePort: number | null = null
let lastScrapeBlocked = false
let blockedUntil = 0

function profileDir(): string {
  // v2: off-screen headed profile (headless profile was burned by eBay bot checks).
  return path.join(app.getPath('userData'), 'psa-ebay-chrome-v2')
}

function portFile(): string {
  return path.join(app.getPath('userData'), 'psa-ebay-chrome-v2.port')
}

function chromeBinary(): string | null {
  const home = app.getPath('home')
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    path.join(home, 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
  ]
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? null
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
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

async function chromeVersion(port: number): Promise<{ ok: boolean; headless: boolean; browserWs?: string }> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(400) })
    if (!response.ok) return { ok: false, headless: false }
    const body = (await response.json()) as { Browser?: unknown; webSocketDebuggerUrl?: unknown; 'User-Agent'?: unknown }
    const browser = typeof body.Browser === 'string' ? body.Browser : ''
    if (!browser.startsWith('Chrome/')) return { ok: false, headless: false }
    const ua = typeof body['User-Agent'] === 'string' ? body['User-Agent'] : ''
    return {
      ok: true,
      headless: /HeadlessChrome/i.test(ua) || /HeadlessChrome/i.test(browser),
      browserWs: typeof body.webSocketDebuggerUrl === 'string' ? body.webSocketDebuggerUrl : undefined
    }
  } catch {
    return { ok: false, headless: false }
  }
}

async function stopEbayChrome(port: number | null): Promise<void> {
  if (port === null) return
  try {
    const info = await chromeVersion(port)
    if (info.browserWs) {
      const socket = await connect(info.browserWs)
      try {
        await command(socket, 'Browser.close', {}, 3_000)
      } catch (error) {
        logSafe(error)
      }
      socket.close()
    }
  } catch (error) {
    logSafe(error)
  }
  await delay(400)
}

async function launchEbayChrome(): Promise<number | null> {
  const binary = chromeBinary()
  if (!binary) return null
  const port = await freePort()
  fs.mkdirSync(profileDir(), { recursive: true })
  // Off-screen headed Chrome — eBay serves "SORRY" shells to HeadlessChrome.
  const child = spawn(
    binary,
    [
      `--user-data-dir=${profileDir()}`,
      '--remote-debugging-address=127.0.0.1',
      `--remote-debugging-port=${port}`,
      '--remote-allow-origins=*',
      '--disable-blink-features=AutomationControlled',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-sync',
      '--window-size=1280,900',
      '--window-position=-2400,-2400',
      'about:blank'
    ],
    { detached: true, stdio: 'ignore' }
  )
  child.unref()
  const deadline = Date.now() + 10_000
  while (Date.now() < deadline) {
    const info = await chromeVersion(port)
    if (info.ok && !info.headless) {
      chromePort = port
      fs.writeFileSync(portFile(), String(port), { encoding: 'utf8', mode: 0o600 })
      return port
    }
    await delay(200)
  }
  return null
}

async function ensureHeadlessChrome(): Promise<number | null> {
  const adopt = async (port: number): Promise<number | null> => {
    const info = await chromeVersion(port)
    if (!info.ok) return null
    // Recycle legacy headless instances that eBay blocks.
    if (info.headless) {
      await stopEbayChrome(port)
      try {
        fs.unlinkSync(portFile())
      } catch {
        // ignore
      }
      chromePort = null
      return launchEbayChrome()
    }
    chromePort = port
    return port
  }

  if (chromePort !== null) {
    const kept = await adopt(chromePort)
    if (kept !== null) return kept
    chromePort = null
  }
  try {
    const saved = Number(fs.readFileSync(portFile(), 'utf8').trim())
    if (Number.isInteger(saved)) {
      const kept = await adopt(saved)
      if (kept !== null) return kept
    }
  } catch {
    // no saved port
  }
  return launchEbayChrome()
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

function command(socket: WebSocket, method: string, params: Record<string, unknown> = {}, timeoutMs = 20_000): Promise<Record<string, unknown>> {
  const id = ++nextCommand
  const result = new Promise<Record<string, unknown>>((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.removeEventListener('message', onMessage)
      reject(new Error(`Chrome timed out on ${method}`))
    }, timeoutMs)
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
      if (message.error) reject(new Error(message.error.message ?? 'Chrome command failed.'))
      else resolve(message.result ?? {})
    }
    socket.addEventListener('message', onMessage)
  })
  socket.send(JSON.stringify({ id, method, params }))
  return result
}

function remoteValue(evaluated: Record<string, unknown>): unknown {
  const remote = evaluated.result
  if (!remote || typeof remote !== 'object') return undefined
  return (remote as { value?: unknown }).value
}

async function scrapeEbayWatchers(ebayItemId: string): Promise<number | null> {
  lastScrapeBlocked = false
  const port = await ensureHeadlessChrome()
  if (port === null) return null
  const created = await fetch('http://127.0.0.1:' + port + '/json/new?about:blank', {
    method: 'PUT',
    signal: AbortSignal.timeout(3_000)
  })
  if (!created.ok) return null
  const page = (await created.json()) as { webSocketDebuggerUrl?: string; id?: string }
  if (!page.webSocketDebuggerUrl) return null
  const socket = await connect(page.webSocketDebuggerUrl)
  try {
    await command(socket, 'Page.enable')
    await command(socket, 'Network.enable')
    await command(socket, 'Network.setUserAgentOverride', {
      userAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      acceptLanguage: 'en-US,en',
      platform: 'MacIntel'
    })
    await command(socket, 'Page.addScriptToEvaluateOnNewDocument', {
      source: 'Object.defineProperty(navigator, "webdriver", { get: () => undefined });'
    })
    const loadWait = new Promise<void>((resolve) => {
      const timer = setTimeout(() => resolve(), 6_000)
      const onMessage = (event: MessageEvent): void => {
        try {
          const message = JSON.parse(String(event.data)) as { method?: string }
          if (message.method !== 'Page.loadEventFired') return
          clearTimeout(timer)
          socket.removeEventListener('message', onMessage)
          resolve()
        } catch {
          // ignore non-JSON frames
        }
      }
      socket.addEventListener('message', onMessage)
    })
    await command(socket, 'Page.navigate', { url: `https://www.ebay.com/itm/${encodeURIComponent(ebayItemId)}` })
    await loadWait
    const started = Date.now()
    let likes: number | null = null
    let listingReady = false
    let blocked = false
    // Build with string concat — embedding parseEbayWatchCount.toString() inside a
    // template literal breaks when the function body contains ` or ${}.
    const parseExpression =
      '(() => {\n' +
      '  const parse = ' +
      parseEbayWatchCount.toString() +
      ';\n' +
      '  const text = document.body ? document.body.innerText : "";\n' +
      '  const html = document.documentElement ? document.documentElement.outerHTML : "";\n' +
      '  const title = document.title || "";\n' +
      '  const href = String(location.href);\n' +
      '  if (/error page|pardon our interruption|checking your browser before you access ebay/i.test(title + "\\n" + text) || /something went wrong on our end/i.test(text)) {\n' +
      '    return { blocked: true, likes: null, ready: false };\n' +
      '  }\n' +
      '  const parts = [];\n' +
      '  const countRe = /"watchCount"\\s*:\\s*\\d+/gi;\n' +
      '  let match;\n' +
      '  while ((match = countRe.exec(html))) {\n' +
      '    parts.push(html.slice(Math.max(0, match.index - 400), Math.min(html.length, match.index + match[0].length + 120)));\n' +
      '    if (parts.length >= 40) break;\n' +
      '  }\n' +
      '  const parsed = parse(' +
      JSON.stringify(ebayItemId) +
      ', text, parts.join("\\n"), title, href);\n' +
      '  return { blocked: false, likes: parsed.likes, ready: parsed.ready };\n' +
      '})()'
    while (Date.now() - started < 14_000) {
      await delay(700)
      const evaluated = await command(socket, 'Runtime.evaluate', {
        expression: parseExpression,
        returnByValue: true
      })
      const snapshot = remoteValue(evaluated) as
        | { blocked?: unknown; likes?: unknown; ready?: unknown }
        | undefined
      if (!snapshot || typeof snapshot !== 'object') continue
      if (snapshot.blocked === true) {
        blocked = true
        break
      }
      if (snapshot.ready === true) listingReady = true
      if (typeof snapshot.likes === 'number' && Number.isFinite(snapshot.likes) && snapshot.likes >= 0) {
        likes = Math.round(snapshot.likes)
        break
      }
    }
    if (blocked) {
      lastScrapeBlocked = true
      blockedUntil = Date.now() + BLOCKED_INTERVAL_MS
      // Next ensure will relaunch off-screen headed Chrome if this session is burned.
      const blockedPort = chromePort
      chromePort = null
      void stopEbayChrome(blockedPort).catch((error) => logSafe(error))
      try {
        fs.unlinkSync(portFile())
      } catch {
        // ignore
      }
      return null
    }
    // Fresh listings often omit watcher text entirely — treat a loaded item page as 0.
    if (likes === null && listingReady) return 0
    return likes
  } finally {
    try {
      await command(socket, 'Page.close', {}, 3_000)
    } catch (error) {
      logSafe(error)
    }
    socket.close()
    if (page.id) {
      await fetch(`http://127.0.0.1:${port}/json/close/${page.id}`, { signal: AbortSignal.timeout(1_000) }).catch(() => undefined)
    }
  }
}

function pickOldest(targets: ListedTarget[]): ListedTarget | null {
  if (targets.length === 0) return null
  const likes = readPsaLikes()
  const ranked = [...targets].sort((a, b) => {
    const aAt = likes[a.id]?.updatedAt ?? 0
    const bAt = likes[b.id]?.updatedAt ?? 0
    if (aAt !== bAt) return aAt - bAt
    return a.id.localeCompare(b.id)
  })
  return ranked[0] ?? null
}

async function scrapeAndSave(
  target: ListedTarget,
  options: { preserveOnMiss?: boolean; nullAsZero?: boolean } = {}
): Promise<boolean> {
  const preserveOnMiss = options.preserveOnMiss !== false
  const nullAsZero = options.nullAsZero === true
  try {
    let likes = await scrapeEbayWatchers(target.ebayItemId)
    if (lastScrapeBlocked) {
      if (nullAsZero) throw new Error('eBay blocked the likes refresh. Try again in a few minutes.')
      return false
    }
    // Manual refresh should always land on a number — treat an unreadable page as 0.
    if (likes === null && nullAsZero) likes = 0
    savePsaLike(target.id, {
      likes,
      ebayItemId: target.ebayItemId,
      updatedAt: Date.now(),
      // Auto scrapes keep the last count when eBay is temporarily unreadable.
      // Manual refresh and ebayItemId changes must not resurrect a prior listing's likes.
      preserveOnNull: preserveOnMiss && likes === null
    })
    onUpdated?.()
    return likes !== null
  } catch (error) {
    logSafe(error)
    if (nullAsZero) throw error
    savePsaLike(target.id, {
      likes: null,
      ebayItemId: target.ebayItemId,
      updatedAt: Date.now(),
      preserveOnNull: preserveOnMiss
    })
    onUpdated?.()
    return false
  }
}

async function refreshOne(): Promise<boolean> {
  const target = pickOldest(queue)
  if (!target?.ebayItemId) return false
  return scrapeAndSave(target)
}

async function acquireLock(): Promise<void> {
  const deadline = Date.now() + 60_000
  while (running) {
    if (Date.now() > deadline) throw new Error('Likes refresh is already busy.')
    await delay(100)
  }
  running = true
}

async function tick(): Promise<void> {
  if (running) return
  running = true
  try {
    await refreshOne()
  } finally {
    running = false
  }
}

/** Manually scrape likes for one listed vault card. */
export async function refreshPsaLike(id: string): Promise<void> {
  const target = queue.find((item) => item.id === id)
  if (!target?.ebayItemId) throw new Error('That listing is not available for a likes refresh.')
  await acquireLock()
  try {
    await scrapeAndSave(target, { preserveOnMiss: false, nullAsZero: true })
  } finally {
    running = false
  }
}

export function setPsaLikesListener(listener: (() => void) | null): void {
  onUpdated = listener
}

export function syncPsaLikesQueue(listed: Array<{ id: string; ebayItemId: string | null | undefined }>): void {
  queue = listed
    .filter((item) => item.id && item.ebayItemId)
    .map((item) => ({ id: item.id, ebayItemId: item.ebayItemId! }))
  const known = new Set(queue.map((item) => item.id))
  const likes = readPsaLikes()
  for (const item of queue) {
    const existing = likes[item.id]
    if (!existing) {
      savePsaLike(item.id, { likes: null, ebayItemId: item.ebayItemId, updatedAt: 0 })
      continue
    }
    if (existing.ebayItemId !== item.ebayItemId) {
      // New eBay listing for the same vault card — start likes over.
      savePsaLike(item.id, { likes: null, ebayItemId: item.ebayItemId, updatedAt: 0 })
    }
  }
  // Drop stale ids from persistence only when rebuilding board would ignore them; keep cache.
  void known
}

function hasMissingLikes(): boolean {
  if (queue.length === 0) return false
  const likes = readPsaLikes()
  return queue.some((item) => likes[item.id]?.likes == null)
}

function intervalMs(): number {
  if (Date.now() < blockedUntil) return Math.max(5_000, blockedUntil - Date.now())
  return hasMissingLikes() ? FAST_INTERVAL_MS : SLOW_INTERVAL_MS
}

function scheduleNext(): void {
  if (!scheduled) return
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    void tick().finally(() => {
      scheduleNext()
    })
  }, intervalMs())
}

export async function startPsaLikesScheduler(): Promise<void> {
  if (scheduled) return
  scheduled = true
  // Initial burst of oldest listings.
  for (let i = 0; i < BURST; i++) {
    if (!scheduled) return
    await tick()
    await delay(250)
  }
  scheduleNext()
}

export function stopPsaLikesScheduler(): void {
  scheduled = false
  if (timer) clearTimeout(timer)
  timer = null
}
