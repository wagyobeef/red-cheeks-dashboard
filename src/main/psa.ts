import { BrowserWindow, session } from 'electron'
import type { LoadStep } from '../shared/fanatics'
import {
  buildPsaSellingBoard,
  isPsaCardUrl,
  parsePurchasePrice,
  psaCardUrl,
  type PsaSoldItem,
  type PsaSellingSnapshot,
  type PsaVaultItem
} from '../shared/psaSelling'
import { closeSignedInChrome, openSignedInChrome, type ChromeCookie, type SignedInSite } from './fanaticsChrome'
import { UserFacingError, logSafe } from './errors'
import { recordInventoryFromPsa } from './inventoryRecord'
import { setPsaLikesListener, startPsaLikesScheduler, stopPsaLikesScheduler, syncPsaLikesQueue } from './psaLikes'
import { fetchPsaCollection } from './psaTrpc'
import {
  clearStoredPsaTokens,
  readPsaLikes,
  readPsaNotes,
  readPsaVaultedDays,
  readStoredPsaTokens,
  savePsaNote,
  savePsaVaultedDays,
  saveStoredPsaTokens
} from './psaStore'

const PARTITION = 'persist:psa-vault'
const LOGIN_URL = 'https://app.collectors.com/signin'
const ACCESS_COOKIE = 'accessToken'
const REFRESH_COOKIE = 'refreshToken'
const DS_COOKIE = 'DS'
const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const psaChromeSite: SignedInSite = {
  id: 'psa',
  host: 'https://app.collectors.com',
  domain: '.collectors.com'
}

type Report = (step: LoadStep) => void
type CacheItem = PsaVaultItem & { ebayItemId: string | null; certNumber: string }
type Cache = { vaulted: CacheItem[]; listed: CacheItem[]; inbound: CacheItem[]; sold: PsaSoldItem[] }

const quiet: Report = () => {}

let cache: Cache | null = null
let signInPromise: Promise<void> | null = null
let signInWindow: BrowserWindow | null = null
let likesListener: ((snapshot: PsaSellingSnapshot) => void) | null = null

function psaSession() {
  return session.fromPartition(PARTITION)
}

function clearCache(): void {
  cache = null
}

export function hasStoredPsaSession(): boolean {
  return readStoredPsaTokens() !== null
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function cookieValue(name: string): Promise<string | null> {
  const cookies = await Promise.race([
    Promise.all([
      psaSession().cookies.get({ url: 'https://app.collectors.com', name }),
      psaSession().cookies.get({ url: 'https://collectors.com', name })
    ]).then(([appCookies, apex]) => [...appCookies, ...apex]),
    delay(800).then(() => null)
  ])
  if (!cookies) return null
  const match = cookies.find((cookie) => cookie.value)
  return match?.value ?? null
}

async function pageCookie(win: BrowserWindow, name: string): Promise<string | null> {
  if (win.isDestroyed()) return null
  try {
    const raw = await win.webContents.executeJavaScript('document.cookie', true)
    if (typeof raw !== 'string') return null
    const part = raw.split('; ').find((item) => item.startsWith(`${name}=`))
    return part ? decodeURIComponent(part.slice(name.length + 1)) : null
  } catch (error) {
    logSafe(error)
    return null
  }
}

function authPage(url: string): boolean {
  try {
    const pathName = new URL(url).pathname
    return (
      pathName === '/signin' ||
      pathName.startsWith('/signin/') ||
      pathName === '/setup-mfa' ||
      pathName.startsWith('/setup-mfa/') ||
      pathName === '/unauthredirect'
    )
  } catch {
    return true
  }
}

async function rememberTokens(accessToken: string, refreshToken: string | null): Promise<void> {
  saveStoredPsaTokens(accessToken, refreshToken)
  // Collectors often stores accessToken as HttpOnly after sign-in. Electron will not
  // let us overwrite those; session.fetch still sends them, and we also pass Bearer.
  const expirationDate = Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 30
  const jar = psaSession().cookies
  const existing = await jar.get({ url: 'https://app.collectors.com' })
  const writable = (name: string): boolean => {
    const cookie = existing.find((entry) => entry.name === name)
    return !cookie || !cookie.httpOnly
  }
  await Promise.all(
    [
      writable(ACCESS_COOKIE) ? [ACCESS_COOKIE, accessToken] : null,
      refreshToken && writable(REFRESH_COOKIE) ? [REFRESH_COOKIE, refreshToken] : null
    ]
      .filter((entry): entry is [string, string] => Boolean(entry))
      .map(([name, value]) =>
        jar
          .set({
            url: 'https://app.collectors.com',
            name,
            value,
            secure: true,
            httpOnly: false,
            sameSite: 'no_restriction',
            expirationDate
          })
          .catch((error) => logSafe(error))
      )
  )
}

async function ensureSessionCookies(): Promise<{ accessToken: string; refreshToken: string | null }> {
  const stored = readStoredPsaTokens()
  const accessToken = (await cookieValue(ACCESS_COOKIE)) ?? stored?.accessToken ?? null
  const refreshToken = (await cookieValue(REFRESH_COOKIE)) ?? stored?.refreshToken ?? null
  if (!accessToken) {
    clearStoredPsaTokens()
    clearCache()
    throw new UserFacingError('Sign in again to PSA Vault.')
  }
  await rememberTokens(accessToken, refreshToken)
  return { accessToken, refreshToken }
}

function withCachedLikes(items: CacheItem[]): PsaVaultItem[] {
  const likes = readPsaLikes()
  const vaultedDays = readPsaVaultedDays()
  return items.map((item) => {
    const cached = likes[item.id]
    return {
      id: item.id,
      name: item.name,
      url: psaCardUrl(item.id),
      listingPrice: item.listingPrice,
      likes: item.listed ? (cached?.likes ?? null) : null,
      vaultedDay: item.vaultedDay ?? vaultedDays[item.id] ?? null,
      listed: item.listed,
      // Never fall back to a cached eBay id — a relist must not keep scraping the old listing.
      ebayItemId: item.listed ? (item.ebayItemId ?? null) : null,
      certNumber: item.certNumber || null,
      likesUpdatedAt: item.listed && cached?.updatedAt && cached.updatedAt > 0 ? cached.updatedAt : null,
      greenValue: item.greenValue ?? null
    }
  })
}

function latestLikesUpdatedAt(): number | null {
  let latest = 0
  for (const entry of Object.values(readPsaLikes())) {
    if (entry.updatedAt > latest) latest = entry.updatedAt
  }
  return latest > 0 ? latest : null
}

function boardFrom(cacheData: Cache): PsaSellingSnapshot {
  return buildPsaSellingBoard(
    withCachedLikes(cacheData.vaulted),
    withCachedLikes(cacheData.listed),
    cacheData.sold,
    readPsaNotes(),
    Date.now(),
    latestLikesUpdatedAt(),
    cacheData.inbound.map((item) => ({
      id: item.id,
      name: item.name,
      url: psaCardUrl(item.id),
      listingPrice: null,
      likes: null,
      vaultedDay: null,
      listed: false,
      ebayItemId: null,
      certNumber: item.certNumber || null
    }))
  )
}

function publishLikesUpdate(): void {
  if (!cache || !likesListener) return
  likesListener(boardFrom(cache))
}

async function fetchVaultData(report: Report): Promise<Cache> {
  const tokens = await ensureSessionCookies()
  report({ id: 'vaulted cards', label: 'Loading vaulted cards' })
  const collection = await fetchPsaCollection(tokens.accessToken)
  report({ id: 'inbound cards', label: 'Loading inbound cards' })
  report({ id: 'listed cards', label: 'Loading listed cards' })
  report({ id: 'sold cards', label: 'Loading sold cards' })

  // Keep previously known vaulted days if a refresh misses CSV dates.
  const previousDays = { ...readPsaVaultedDays() }
  if (cache) {
    for (const item of [...cache.vaulted, ...cache.listed]) {
      if (item.vaultedDay != null) previousDays[item.id] = item.vaultedDay
    }
  }
  for (const item of collection.vaulted) {
    if (item.vaultedDay == null && previousDays[item.id] != null) item.vaultedDay = previousDays[item.id]!
  }
  const nextDays: Record<string, number> = { ...previousDays }
  for (const item of collection.vaulted) {
    if (item.vaultedDay != null) nextDays[item.id] = item.vaultedDay
  }
  savePsaVaultedDays(nextDays)

  syncPsaLikesQueue(collection.listed)
  void startPsaLikesScheduler().catch((error) => logSafe(error))
  return collection
}

export function setPsaSellingLikesListener(listener: ((snapshot: PsaSellingSnapshot) => void) | null): void {
  likesListener = listener
  setPsaLikesListener(listener ? publishLikesUpdate : null)
}

export async function psaSellingBoard(refresh: boolean, report: Report = quiet): Promise<PsaSellingSnapshot> {
  if (!hasStoredPsaSession()) return { status: 'signed-out' }
  if (refresh || !cache) cache = await fetchVaultData(report)
  else {
    syncPsaLikesQueue(cache.listed)
    void startPsaLikesScheduler().catch((error) => logSafe(error))
  }
  report({ id: 'prepare', label: 'Preparing your vault' })
  const snapshot = boardFrom(cache)
  recordInventoryFromPsa(snapshot)
  return snapshot
}

export async function updatePsaItem(input: { id: string; purchasePrice: number | null }): Promise<PsaSellingSnapshot> {
  if (!input.id) throw new UserFacingError('That card could not be updated.')
  savePsaNote(input.id, { purchasePrice: input.purchasePrice })
  if (!hasStoredPsaSession()) return { status: 'signed-out' }
  if (!cache) cache = await fetchVaultData(quiet)
  const snapshot = boardFrom(cache)
  recordInventoryFromPsa(snapshot)
  return snapshot
}

export function parsePsaUpdate(input: unknown): { id: string; purchasePrice: number | null } {
  const record = typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {}
  const id = typeof record.id === 'string' ? record.id.trim() : ''
  if (!id) throw new UserFacingError('That card could not be updated.')
  return { id, purchasePrice: parsePurchasePrice(record.purchasePrice) }
}

async function collectorsChromeCookies(): Promise<ChromeCookie[]> {
  await ensureSessionCookies()
  const jar = await psaSession().cookies.get({ url: 'https://app.collectors.com' })
  const wanted = new Set([ACCESS_COOKIE, REFRESH_COOKIE, DS_COOKIE, 'DSR', 'idToken', 'collectors_id'])
  const cookies: ChromeCookie[] = []
  for (const cookie of jar) {
    if (!wanted.has(cookie.name) || !cookie.value) continue
    // Collectors keeps access/refresh/idToken as host-only on app.collectors.com.
    // Passing `.collectors.com` makes a fresh Chrome profile drop the session.
    const hostOnly = Boolean(cookie.hostOnly) || !cookie.domain?.startsWith('.')
    cookies.push({
      name: cookie.name,
      value: cookie.value,
      httpOnly: Boolean(cookie.httpOnly),
      secure: cookie.secure !== false,
      sameSite:
        cookie.sameSite === 'no_restriction' ? 'None' : cookie.sameSite === 'strict' ? 'Strict' : 'Lax',
      path: cookie.path || '/',
      ...(hostOnly ? {} : { domain: cookie.domain || psaChromeSite.domain }),
      ...(typeof cookie.expirationDate === 'number' ? { expires: cookie.expirationDate } : {})
    })
  }
  if (!cookies.some((cookie) => cookie.name === ACCESS_COOKIE)) {
    const stored = readStoredPsaTokens()
    if (!stored?.accessToken) throw new UserFacingError('Sign in again to PSA Vault.')
    cookies.push({ name: ACCESS_COOKIE, value: stored.accessToken, httpOnly: true, secure: true, sameSite: 'Lax' })
    if (stored.refreshToken) {
      cookies.push({
        name: REFRESH_COOKIE,
        value: stored.refreshToken,
        httpOnly: true,
        secure: true,
        sameSite: 'Lax'
      })
    }
  }
  return cookies
}

export async function openPsaListing(url: string): Promise<void> {
  if (!isPsaCardUrl(url)) throw new UserFacingError('That PSA Vault card could not be opened.')
  const cookies = await collectorsChromeCookies()
  await openSignedInChrome(url, cookies, psaChromeSite)
}

async function clearLoginStorage(): Promise<void> {
  await psaSession().clearStorageData()
}

async function runPsaSignIn(report: Report): Promise<void> {
  await clearLoginStorage()
  clearStoredPsaTokens()
  clearCache()
  stopPsaLikesScheduler()
  const win = new BrowserWindow({
    width: 960,
    height: 820,
    show: true,
    title: 'Sign in to PSA Vault',
    webPreferences: {
      session: psaSession(),
      partition: PARTITION,
      nodeIntegration: false,
      contextIsolation: true
    }
  })
  signInWindow = win
  win.setMenuBarVisibility(false)

  let settled = false
  const done = new Promise<void>((resolve, reject) => {
    const fail = (message: string): void => {
      if (settled) return
      settled = true
      reject(new UserFacingError(message))
    }
    const succeed = (): void => {
      if (settled) return
      settled = true
      resolve()
    }

    win.on('closed', () => {
      if (signInWindow === win) signInWindow = null
      fail('PSA Vault sign-in was cancelled.')
    })

    const poll = async (): Promise<void> => {
      while (!settled && !win.isDestroyed()) {
        const url = win.webContents.getURL()
        report({ id: 'sign-in', label: authPage(url) ? 'Waiting for PSA Vault sign-in' : 'Saving your PSA session' })
        if (!authPage(url)) {
          const access =
            (await pageCookie(win, ACCESS_COOKIE)) ??
            (await cookieValue(ACCESS_COOKIE)) ??
            (await pageCookie(win, DS_COOKIE)) ??
            (await cookieValue(DS_COOKIE))
          const refresh = (await pageCookie(win, REFRESH_COOKIE)) ?? (await cookieValue(REFRESH_COOKIE))
          if (access) {
            const token = (await cookieValue(ACCESS_COOKIE)) ?? (await pageCookie(win, ACCESS_COOKIE)) ?? access
            await rememberTokens(token, refresh)
            succeed()
            if (!win.isDestroyed()) win.close()
            return
          }
        }
        await delay(700)
      }
    }

    void win
      .loadURL(LOGIN_URL, { userAgent: BROWSER_UA })
      .then(() => {
        report({ id: 'open', label: 'Opening PSA Vault' })
        void poll()
      })
      .catch((error) => {
        logSafe(error)
        fail('PSA Vault could not be opened.')
      })
  })

  await done
}

export function signInToPsa(report: Report = quiet): Promise<void> {
  if (!signInPromise) {
    signInPromise = runPsaSignIn(report).finally(() => {
      signInPromise = null
    })
  }
  return signInPromise
}

export async function signOutOfPsa(): Promise<void> {
  if (signInWindow && !signInWindow.isDestroyed()) signInWindow.close()
  stopPsaLikesScheduler()
  clearStoredPsaTokens()
  clearCache()
  await psaSession().clearStorageData().catch((error) => logSafe(error))
  await closeSignedInChrome(psaChromeSite)
}
