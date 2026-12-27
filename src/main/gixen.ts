import { session, shell } from 'electron'
import {
  applyGixenEndTimes,
  buildEbayAuctionsBoard,
  buildGixenCreatePayload,
  buildGixenUpdatePayload,
  isEbayItemUrl,
  looksLoggedIntoGixen,
  parseEbaySnipeCreate,
  parseEbaySnipeDelete,
  parseEbaySnipeUpdate,
  parseGixenApiEndTimes,
  parseGixenSnipes,
  type EbayAuctionsSnapshot,
  type EbaySnipe,
  type EbayWatchItem
} from '../shared/ebayAuctions'
import type { LoadStep } from '../shared/fanatics'
import { UserFacingError, logSafe } from './errors'
import { loadEbayWatchListSafe } from './ebayTrading'
import {
  clearGixenCredentials,
  getGixenConnectionState,
  getGixenCredentials,
  hasStoredGixenSession,
  saveGixenCredentials
} from './gixenStore'

const PARTITION = 'persist:gixen'
const BASE = 'https://www.gixen.com/main/'
const LOGIN_URL = `${BASE}home_1.php`
const HOME_URL = `${BASE}home_2.php`
const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

type Report = (step: LoadStep) => void
const quiet: Report = () => {}

let cache: EbaySnipe[] | null = null
let watchCache: {
  items: EbayWatchItem[]
  ebaySignedIn: boolean
  message: string | null
} | null = null
let loginPromise: Promise<string> | null = null

function gixenSession() {
  return session.fromPartition(PARTITION)
}

function clearCache(): void {
  cache = null
  watchCache = null
}

function resolveGixenUrl(action: string): string {
  try {
    const url = new URL(action || 'home_2.php', BASE)
    const host = url.hostname.toLowerCase()
    if (url.protocol !== 'https:' || !(host === 'gixen.com' || host.endsWith('.gixen.com'))) {
      throw new UserFacingError('Gixen returned an unexpected form URL.')
    }
    return url.toString()
  } catch (error) {
    if (error instanceof UserFacingError) throw error
    throw new UserFacingError('Gixen returned an unexpected form URL.')
  }
}

async function postForm(action: string, fields: Record<string, string>): Promise<string> {
  const body = new URLSearchParams()
  for (const [key, value] of Object.entries(fields)) body.set(key, value)
  const response = await gixenSession().fetch(resolveGixenUrl(action), {
    method: 'POST',
    headers: {
      Accept: 'text/html,application/xhtml+xml',
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': BROWSER_UA
    },
    body,
    signal: AbortSignal.timeout(30_000)
  })
  if (!response.ok) {
    throw new UserFacingError(`Gixen responded with HTTP ${response.status}.`)
  }
  return await response.text()
}

async function fetchHomeHtml(): Promise<string> {
  const response = await gixenSession().fetch(HOME_URL, {
    method: 'GET',
    headers: {
      Accept: 'text/html,application/xhtml+xml',
      'User-Agent': BROWSER_UA
    },
    signal: AbortSignal.timeout(30_000)
  })
  if (!response.ok) {
    throw new UserFacingError(`Gixen responded with HTTP ${response.status}.`)
  }
  return await response.text()
}

async function loginWithStoredCredentials(report: Report): Promise<string> {
  const credentials = getGixenCredentials()
  if (!credentials) throw new UserFacingError('Save your Gixen username and password first.')

  report({ id: 'sign-in', label: 'Signing in to Gixen' })
  await gixenSession().clearStorageData().catch((error) => logSafe(error))

  await postForm(LOGIN_URL, {
    username: credentials.username,
    password: credentials.password,
    signin: 'signin',
    Submit: 'Log in Now'
  })

  const home = await fetchHomeHtml()
  if (!looksLoggedIntoGixen(home)) {
    throw new UserFacingError('Gixen did not accept that username and password.')
  }
  return home
}

async function ensureLoggedIn(report: Report): Promise<string> {
  if (!loginPromise) {
    loginPromise = loginWithStoredCredentials(report).finally(() => {
      loginPromise = null
    })
  }
  return loginPromise
}

async function fetchApiEndTimes(): Promise<ReturnType<typeof parseGixenApiEndTimes>> {
  const credentials = getGixenCredentials()
  if (!credentials) return {}
  try {
    const url = new URL('https://www.gixen.com/api.php')
    url.searchParams.set('username', credentials.username)
    url.searchParams.set('password', credentials.password)
    url.searchParams.set('listsnipesmain', '1')
    const response = await gixenSession().fetch(url.toString(), {
      method: 'GET',
      headers: { Accept: 'text/plain,text/html', 'User-Agent': BROWSER_UA },
      signal: AbortSignal.timeout(20_000)
    })
    if (!response.ok) return {}
    return parseGixenApiEndTimes(await response.text())
  } catch (error) {
    logSafe(error)
    return {}
  }
}

function hasRemaining(snipe: EbaySnipe): boolean {
  return snipe.remainingSeconds !== null && Number.isFinite(snipe.remainingSeconds)
}

/** Keep prior remaining times by eBay item id when a mutate response omits them. */
function preserveRemaining(previous: EbaySnipe[] | null, next: EbaySnipe[]): EbaySnipe[] {
  if (!previous?.length) return next
  const prior = new Map(previous.map((snipe) => [snipe.id, snipe]))
  return next.map((snipe) => {
    if (hasRemaining(snipe)) return snipe
    const fromCache = prior.get(snipe.id)
    if (!fromCache || !hasRemaining(fromCache)) return snipe
    return {
      ...snipe,
      remainingSeconds: fromCache.remainingSeconds,
      remainingLabel: fromCache.remainingLabel
    }
  })
}

async function finalizeSnipes(snipes: EbaySnipe[], report: Report = quiet): Promise<EbaySnipe[]> {
  if (snipes.every(hasRemaining)) return snipes
  report({ id: 'end-times', label: 'Loading auction end times' })
  return applyGixenEndTimes(snipes, await fetchApiEndTimes())
}

async function loadSnipes(report: Report): Promise<EbaySnipe[]> {
  report({ id: 'snipes', label: 'Loading My Snipes from Gixen' })
  const html = await ensureLoggedIn(report)
  return finalizeSnipes(parseGixenSnipes(html), report)
}

async function loadWatchlist(report: Report, refresh: boolean): Promise<{
  items: EbayWatchItem[]
  ebaySignedIn: boolean
  message: string | null
}> {
  if (!refresh && watchCache) return watchCache
  report({ id: 'watchlist', label: 'Loading your eBay watchlist' })
  watchCache = await loadEbayWatchListSafe(report)
  return watchCache
}

async function boardFrom(snipes: EbaySnipe[], report: Report = quiet, refreshWatch = false): Promise<EbayAuctionsSnapshot> {
  const watch = await loadWatchlist(report, refreshWatch)
  return buildEbayAuctionsBoard(snipes, watch.items, {
    ebaySignedIn: watch.ebaySignedIn,
    watchlistMessage: watch.message
  })
}

export { hasStoredGixenSession, getGixenConnectionState }

export async function ebayAuctionsBoard(refresh: boolean, report: Report = quiet): Promise<EbayAuctionsSnapshot> {
  if (!hasStoredGixenSession()) return { status: 'signed-out' }
  try {
    if (refresh || !cache) cache = await loadSnipes(report)
    report({ id: 'prepare', label: 'Preparing your snipes' })
    return await boardFrom(cache, report, refresh || !watchCache)
  } catch (error) {
    if (error instanceof UserFacingError && /username and password|Save your Gixen/i.test(error.message)) {
      clearCache()
      return { status: 'error', message: error.message }
    }
    throw error
  }
}

/** Reload only the eBay watchlist, keeping the Gixen snipes already loaded. */
export async function refreshEbayWatchlist(): Promise<EbayAuctionsSnapshot> {
  if (!hasStoredGixenSession()) return { status: 'signed-out' }
  if (!cache) cache = await loadSnipes(quiet)
  return await boardFrom(cache, quiet, true)
}

export async function updateEbaySnipe(input: unknown): Promise<EbayAuctionsSnapshot> {
  const { id, scheduledBid } = parseEbaySnipeUpdate(input)
  if (!hasStoredGixenSession()) return { status: 'signed-out' }
  if (!cache) cache = await loadSnipes(quiet)
  const snipe = cache.find((item) => item.id === id)
  if (!snipe) throw new UserFacingError('That snipe could not be found on Gixen.')
  if (!snipe.dbidid) throw new UserFacingError('That snipe is missing a Gixen id and cannot be updated.')

  const previous = cache
  await ensureLoggedIn(quiet)
  const html = await postForm(snipe.modifyAction, buildGixenUpdatePayload(snipe, scheduledBid))
  if (!looksLoggedIntoGixen(html)) {
    clearCache()
    throw new UserFacingError('Sign in to Gixen again.')
  }
  let next = preserveRemaining(previous, parseGixenSnipes(html))
  const updated = next.find((item) => item.id === id)
  if (!updated || Math.abs(updated.scheduledBid - scheduledBid) > 0.009) {
    cache = await loadSnipes(quiet)
    const confirmed = cache.find((item) => item.id === id)
    if (!confirmed || Math.abs(confirmed.scheduledBid - scheduledBid) > 0.009) {
      throw new UserFacingError('Gixen did not confirm the scheduled bid change.')
    }
    return await boardFrom(cache, quiet, false)
  }
  cache = await finalizeSnipes(next)
  return await boardFrom(cache, quiet, false)
}

export async function createEbaySnipe(input: unknown): Promise<EbayAuctionsSnapshot> {
  const { id, scheduledBid } = parseEbaySnipeCreate(input)
  if (!hasStoredGixenSession()) return { status: 'signed-out' }
  const credentials = getGixenCredentials()
  if (!credentials) throw new UserFacingError('Save your Gixen username and password first.')
  if (!cache) cache = await loadSnipes(quiet)
  if (cache.some((item) => item.id === id)) {
    throw new UserFacingError('That item already has a scheduled snipe on Gixen.')
  }

  await ensureLoggedIn(quiet)
  const html = await postForm(
    'home_2.php',
    buildGixenCreatePayload({
      id,
      scheduledBid,
      username: credentials.username
    })
  )
  if (!looksLoggedIntoGixen(html)) {
    clearCache()
    throw new UserFacingError('Sign in to Gixen again.')
  }

  let next = parseGixenSnipes(html)
  let created = next.find((item) => item.id === id)
  if (!created || Math.abs(created.scheduledBid - scheduledBid) > 0.009) {
    cache = await loadSnipes(quiet)
    created = cache.find((item) => item.id === id)
    if (!created || Math.abs(created.scheduledBid - scheduledBid) > 0.009) {
      throw new UserFacingError('Gixen did not confirm the scheduled snipe.')
    }
    watchCache = null
    return await boardFrom(cache, quiet, true)
  }

  cache = await finalizeSnipes(preserveRemaining(cache, next))
  watchCache = null
  return await boardFrom(cache, quiet, true)
}

export async function deleteEbaySnipe(input: unknown): Promise<EbayAuctionsSnapshot> {
  const { id } = parseEbaySnipeDelete(input)
  if (!hasStoredGixenSession()) return { status: 'signed-out' }
  if (!cache) cache = await loadSnipes(quiet)
  const snipe = cache.find((item) => item.id === id)
  if (!snipe) throw new UserFacingError('That snipe could not be found on Gixen.')
  if (!snipe.dbidid || Object.keys(snipe.deleteFields).length === 0) {
    throw new UserFacingError('That snipe is missing a Gixen delete control.')
  }

  const previous = cache
  await ensureLoggedIn(quiet)
  const html = await postForm(snipe.deleteAction, snipe.deleteFields)
  if (!looksLoggedIntoGixen(html)) {
    clearCache()
    throw new UserFacingError('Sign in to Gixen again.')
  }
  const parsed = parseGixenSnipes(html)
  if (parsed.some((item) => item.id === id)) {
    cache = await loadSnipes(quiet)
    if (cache.some((item) => item.id === id)) {
      throw new UserFacingError('Gixen did not confirm the snipe deletion.')
    }
    return await boardFrom(cache, quiet, false)
  }
  // Drop by eBay item id and keep prior remaining times so sort order doesn't jump.
  cache = await finalizeSnipes(preserveRemaining(previous, parsed).filter((item) => item.id !== id))
  return await boardFrom(cache, quiet, false)
}

export async function purgeOldEbaySnipes(): Promise<EbayAuctionsSnapshot> {
  if (!hasStoredGixenSession()) return { status: 'signed-out' }
  await ensureLoggedIn(quiet)
  const html = await postForm('home_2.php', {
    purgecompleted: '1',
    gixenlinkcontinue: '1'
  })
  if (!looksLoggedIntoGixen(html)) {
    clearCache()
    throw new UserFacingError('Sign in to Gixen again.')
  }
  cache = await loadSnipes(quiet)
  watchCache = null
  return await boardFrom(cache, quiet, true)
}

export async function openEbayListing(url: string): Promise<void> {
  const target = url.trim()
  if (!isEbayItemUrl(target)) throw new UserFacingError('That eBay listing could not be opened.')
  await shell.openExternal(target)
}

export function saveGixenConnection(input: { username: string; password: string }): void {
  saveGixenCredentials(input)
  clearCache()
}

export async function signInToGixen(report: Report = quiet): Promise<void> {
  if (!hasStoredGixenSession()) throw new UserFacingError('Save your Gixen username and password first.')
  clearCache()
  await loadSnipes(report)
}

export async function signOutOfGixen(): Promise<void> {
  clearGixenCredentials()
  clearCache()
  await gixenSession().clearStorageData().catch((error) => logSafe(error))
}

export { parseEbaySnipeUpdate, parseEbaySnipeDelete, parseEbaySnipeCreate }
