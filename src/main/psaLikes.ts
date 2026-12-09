import { app } from 'electron'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { logSafe } from './errors'
import { readPsaLikes, savePsaLike } from './psaStore'

const FAST_INTERVAL_MS = 15_000
const SLOW_INTERVAL_MS = 30_000
const BURST = 5

type ListedTarget = { id: string; ebayItemId: string }

let queue: ListedTarget[] = []
let timer: NodeJS.Timeout | null = null
let scheduled = false
let running = false
let onUpdated: (() => void) | null = null
let chromePort: number | null = null

function profileDir(): string {
  return path.join(app.getPath('userData'), 'psa-ebay-chrome')
}

function portFile(): string {
  return path.join(app.getPath('userData'), 'psa-ebay-chrome.port')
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

async function ensureHeadlessChrome(): Promise<number | null> {
  if (chromePort !== null && (await isDebuggableChrome(chromePort))) return chromePort
  try {
    const saved = Number(fs.readFileSync(portFile(), 'utf8').trim())
    if (Number.isInteger(saved) && (await isDebuggableChrome(saved))) {
      chromePort = saved
      return saved
    }
  } catch {
    // no saved port
  }
  const binary = chromeBinary()
  if (!binary) return null
  const port = await freePort()
  fs.mkdirSync(profileDir(), { recursive: true })
  const child = spawn(
    binary,
    [
      `--user-data-dir=${profileDir()}`,
      '--remote-debugging-address=127.0.0.1',
      `--remote-debugging-port=${port}`,
      '--remote-allow-origins=*',
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-sync',
      'about:blank'
    ],
    { detached: true, stdio: 'ignore' }
  )
  child.unref()
  const deadline = Date.now() + 8_000
  while (Date.now() < deadline) {
    if (await isDebuggableChrome(port)) {
      chromePort = port
      fs.writeFileSync(portFile(), String(port), { encoding: 'utf8', mode: 0o600 })
      return port
    }
    await delay(200)
  }
  return null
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
    while (Date.now() - started < 14_000) {
      await delay(700)
      // Return a plain number: >=0 watchers, -1 = item page loaded with no watcher text, null = not ready.
      const evaluated = await command(socket, 'Runtime.evaluate', {
        expression: `(() => {
          const text = document.body ? document.body.innerText : ''
          const html = document.documentElement ? document.documentElement.outerHTML : ''
          const ready =
            /ebay\\.com\\/itm\\//i.test(String(location.href)) &&
            (Boolean(document.querySelector('#itemTitle, .x-item-title, [data-testid="x-item-title"], h1')) ||
              /Item specifics|About this item|Add to Watchlist|Add to watch list|Buy It Now|Place bid|Quantity:/i.test(text))
          const patterns = [
            /(\\d+)\\s*watchers?/i,
            /(\\d+)\\s*have this in (?:their )?watchlist/i,
            /(\\d+)\\s*people are watching/i,
            /watching\\s*\\((\\d+)\\)/i,
            /"watchCount"\\s*:\\s*(\\d+)/i,
            /"watchingCount"\\s*:\\s*(\\d+)/i,
            /"numWatchers"\\s*:\\s*(\\d+)/i,
            /"watchers"\\s*:\\s*(\\d+)/i
          ]
          for (const pattern of patterns) {
            const match = text.match(pattern) || html.match(pattern)
            if (match) return Number(match[1])
          }
          return ready ? -1 : null
        })()`,
        returnByValue: true
      })
      const value = remoteValue(evaluated)
      if (value === -1) {
        listingReady = true
        continue
      }
      if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
        likes = Math.round(value)
        break
      }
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
    savePsaLike(target.id, {
      likes: nullAsZero ? 0 : null,
      ebayItemId: target.ebayItemId,
      updatedAt: Date.now(),
      preserveOnNull: preserveOnMiss && !nullAsZero
    })
    onUpdated?.()
    return nullAsZero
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
