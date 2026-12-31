import { BrowserWindow, session } from 'electron'
import {
  altListingIdFromUrl,
  applyWatcherFlags,
  buildAltBoard,
  chooseWatchingIds,
  isAltCardUrl,
  isAltListingUrl,
  parseActiveAuctionCycles,
  altBuyNowFresh,
  altGradeParts,
  lowerAltBuyNow,
  lowestAltBuyNow,
  parseAltActiveListings,
  parseAltLiveExternalBuyNow,
  parseAltPublicListingCert,
  parseAltPublicListingIdentity,
  parseMyAuction,
  parseStytchSession,
  parseWatchToggle,
  parseWatcherFlags,
  watchingCandidates,
  type AltListingCert,
  type AltPlacement,
  type AltSnapshot,
  type ParsedAltLot
} from '../shared/alt'
import {
  altCertResearchUrl,
  altCertSearchUrl,
  cardLadderGrader,
  isAltCertUrl,
  normalizeGradeCert,
  parseAltCert
} from '../shared/certPages'
import { parseMarketPrice, tokenExpired, tokenExpiry, type LoadStep } from '../shared/fanatics'
import {
  clearChromeCookies,
  closeSignedInChrome,
  fanaticsChromeSite,
  openSignedInChrome,
  type ChromeCookie,
  type SignedInSite
} from './fanaticsChrome'
import { UserFacingError, logSafe } from './errors'
import {
  altBuyNowCacheCurrent,
  altBuyNowPrices,
  clearStoredAltSession,
  readAltBuyNowCards,
  readAltBuyNowLots,
  readAltNotes,
  readStoredAltSession,
  readWatchingSample,
  markAltBuyNowCacheCurrent,
  saveAltBuyNowCache,
  saveAltNote,
  saveStoredAltSession,
  saveWatchingSample,
  type AltBuyNowLotCache
} from './altStore'

const PARTITION = 'persist:alt'
const API_URL = 'https://alt-platform-server.production.internal.onlyalt.com/graphql'
const LOGIN_URL = 'https://alt.xyz/login'
const SESSION_URL = 'https://api.stytch.com/sdk/v1/sessions/authenticate'
const PUBLIC_TOKEN = 'public-token-live-b46d695e-c943-4d41-809f-fe40b713fdc8'
const SESSION_COOKIE = 'stytch_session'
const JWT_COOKIE = 'stytch_session_jwt'
const WATCH_BATCH = 25
const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

export const altChromeSite: SignedInSite = {
  id: 'alt',
  host: 'https://alt.xyz',
  domain: '.alt.xyz',
  extraHosts: ['https://www.alt.xyz']
}

const ALT_COOKIE_NAMES = [SESSION_COOKIE, JWT_COOKIE]

const AUCTION_CONTEXT = `
  query AltAuctionContext {
    auctionCycles {
      id
      name
      state
      expiresAt
    }
  }
`

const MY_AUCTION = `
  query MyAuction {
    myAuction {
      itemDetails { itemName }
      listingId
      status
      currentBid
      userMaxBid
      auctionCycleId
    }
  }
`

const WATCHERS = `
  query UniversalWatcherCounts($input: [UniversalWatcherCountInput!]!) {
    universalWatcherCounts(input: $input) {
      sourceId
      watching
    }
  }
`

const TOGGLE_WATCH = `
  mutation ToggleUniversalWatchlist($input: ToggleUnviersalWatchlistInput!) {
    toggleUnviersalWatchlist(input: $input) {
      result {
        watching
        sourceId
      }
      error {
        __typename
        ... on BaseApiError {
          message
        }
      }
    }
  }
`

type Report = (step: LoadStep) => void
type Cache = { lots: ParsedAltLot[]; cycleIds: string[]; auctionName: string | null }

const quiet: Report = () => {}

let cache: Cache | null = null
let jwtCache: string | null = null
let refreshing: Promise<string> | null = null
let signInPromise: Promise<void> | null = null
let signInWindow: BrowserWindow | null = null

function altSession() {
  return session.fromPartition(PARTITION)
}

function clearBidCache(): void {
  cache = null
}

const sessionListeners: Array<() => void> = []

export function whenAltSessionCleared(listener: () => void): void {
  sessionListeners.push(listener)
}

function notifySessionCleared(): void {
  for (const listener of sessionListeners) {
    try {
      listener()
    } catch (error) {
      logSafe(error)
    }
  }
}

function clearSessionTokens(): void {
  jwtCache = null
  clearBidCache()
  clearStoredAltSession()
  notifySessionCleared()
  void altSession()
    .clearStorageData()
    .catch((error) => logSafe(error))
  void closeSignedInChrome(altChromeSite)
  void clearChromeCookies(fanaticsChromeSite, altChromeSite, ALT_COOKIE_NAMES)
}

export function hasStoredAltSession(): boolean {
  return readStoredAltSession() !== null
}

async function cookieValue(name: string): Promise<string | null> {
  const cookies = await Promise.race([
    Promise.all([
      altSession().cookies.get({ url: 'https://alt.xyz', name }),
      altSession().cookies.get({ url: 'https://www.alt.xyz', name })
    ]).then(([apex, www]) => [...apex, ...www]),
    delay(800).then(() => null)
  ])
  if (!cookies) return null
  const match = cookies.find((cookie) => cookie.value)
  return match?.value ?? null
}

async function pageCookie(win: BrowserWindow, name: string): Promise<string | null> {
  if (win.isDestroyed()) return null
  const url = win.webContents.getURL()
  if (!url.startsWith('https://www.alt.xyz') && !url.startsWith('https://alt.xyz')) return null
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

function telemetryHeader(): string {
  const blob = {
    event_id: `event-id-${crypto.randomUUID()}`,
    app_session_id: `app-session-id-${crypto.randomUUID()}`,
    persistent_id: `persistent-id-${crypto.randomUUID()}`,
    client_sent_at: new Date().toISOString(),
    timezone: 'America/Los_Angeles',
    app: { identifier: 'alt.xyz' },
    sdk: { identifier: 'Stytch.js Javascript SDK', version: '5.40.0' }
  }
  return Buffer.from(JSON.stringify(blob)).toString('base64')
}

async function stytchAuthenticate(sessionToken: string): Promise<{ sessionToken: string; sessionJwt: string }> {
  const authorization = Buffer.from(`${PUBLIC_TOKEN}:${sessionToken}`).toString('base64')
  let response: Response
  try {
    response = await fetch(SESSION_URL, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${authorization}`,
        'Content-Type': 'application/json',
        'User-Agent': BROWSER_UA,
        'X-SDK-Client': telemetryHeader(),
        'X-SDK-Parent-Host': 'https://alt.xyz',
        Origin: 'https://alt.xyz',
        Referer: 'https://alt.xyz/'
      },
      body: JSON.stringify({}),
      signal: AbortSignal.timeout(20_000)
    })
  } catch (error) {
    logSafe(error)
    throw new UserFacingError('Alt could not be reached.')
  }

  const body = await response.json().catch(() => null)
  const next = parseStytchSession(body)
  if (response.status === 401 || response.status === 403) throw new UserFacingError('Sign in again to Alt.')
  if (!response.ok || !next) throw new UserFacingError('Alt could not be read.')
  return next
}

async function rememberSession(sessionToken: string, sessionJwt: string): Promise<void> {
  saveStoredAltSession(sessionToken)
  jwtCache = sessionJwt
  const expirationDate = Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 365
  await Promise.all(
    [
      [SESSION_COOKIE, sessionToken],
      [JWT_COOKIE, sessionJwt]
    ].map(([name, value]) =>
      altSession()
        .cookies.set({
          url: 'https://alt.xyz',
          name,
          value,
          secure: true,
          httpOnly: false,
          sameSite: 'lax',
          expirationDate
        })
        .catch((error) => logSafe(error))
    )
  )
}

async function refreshSession(report: Report): Promise<string> {
  const stored = readStoredAltSession()
  const cookieToken = await cookieValue(SESSION_COOKIE)
  const candidates = [stored, cookieToken].filter((token, index, list): token is string => Boolean(token) && list.indexOf(token) === index)
  if (candidates.length === 0) {
    clearSessionTokens()
    throw new UserFacingError('Sign in again to Alt.')
  }
  report({ id: 'refresh', label: 'Refreshing your Alt session' })
  let rejected = false
  for (const sessionToken of candidates) {
    try {
      const next = await stytchAuthenticate(sessionToken)
      await rememberSession(next.sessionToken, next.sessionJwt)
      return next.sessionJwt
    } catch (error) {
      if (!(error instanceof UserFacingError) || error.message !== 'Sign in again to Alt.') throw error
      rejected = true
    }
  }
  if (rejected) clearSessionTokens()
  throw new UserFacingError('Sign in again to Alt.')
}

async function sessionJwt(report: Report, force = false): Promise<string> {
  if (!force && jwtCache && !tokenExpired(jwtCache)) return jwtCache
  if (!force) {
    const cookieJwt = await cookieValue(JWT_COOKIE)
    if (cookieJwt && !tokenExpired(cookieJwt)) {
      jwtCache = cookieJwt
      return cookieJwt
    }
  }
  if (!force && refreshing) return refreshing
  const pending = refreshSession(report).finally(() => {
    if (refreshing === pending) refreshing = null
  })
  refreshing = pending
  return pending
}

function authFailed(status: number, body: { errors?: { message?: unknown; extensions?: { code?: unknown } }[] } | null): boolean {
  if (status === 401 || (status === 403 && body)) return true
  return (
    body?.errors?.some((error) => {
      const code = typeof error.extensions?.code === 'string' ? error.extensions.code : ''
      const message = typeof error.message === 'string' ? error.message : ''
      return /auth/i.test(code) || /unauthenticated|sign in/i.test(message)
    }) ?? false
  )
}

export async function altQuery(
  operationName: string,
  query: string,
  variables: Record<string, unknown>,
  report: Report,
  mutation = false
): Promise<unknown> {
  return requestAlt(operationName, query, variables, report, mutation, false)
}

async function requestAlt(
  operationName: string,
  query: string,
  variables: Record<string, unknown>,
  report: Report,
  mutation: boolean,
  retried: boolean
): Promise<unknown> {
  const jwt = await sessionJwt(report, retried)
  let response: Response
  try {
    response = await fetch(`${API_URL}/${operationName}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': BROWSER_UA,
        Origin: 'https://alt.xyz',
        Referer: 'https://alt.xyz/',
        authorization: `Bearer ${jwt}`,
        ...(mutation ? { 'Idempotency-Key': crypto.randomUUID() } : { 'allow-read-replica': 'true' })
      },
      body: JSON.stringify({ operationName, query, variables }),
      signal: AbortSignal.timeout(20_000)
    })
  } catch (error) {
    logSafe(error)
    throw new UserFacingError('Alt could not be reached.')
  }

  const body = (await response.json().catch(() => null)) as {
    data?: unknown
    errors?: { message?: unknown; extensions?: { code?: unknown } }[]
  } | null
  if (authFailed(response.status, body) && !retried) {
    jwtCache = null
    return requestAlt(operationName, query, variables, report, mutation, true)
  }
  if (authFailed(response.status, body)) {
    clearSessionTokens()
    throw new UserFacingError('Sign in again to Alt.')
  }
  if (!response.ok || !body?.data || typeof body.data !== 'object') {
    throw new UserFacingError('Alt could not be read.')
  }
  return body
}

async function watchFlags(ids: readonly string[], report: Report): Promise<Record<string, boolean>> {
  const flags: Record<string, boolean> = {}
  if (ids.length === 0) return flags
  report({ id: 'watch', label: 'Checking which lots you are watching' })
  for (let index = 0; index < ids.length; index += WATCH_BATCH) {
    const input = ids.slice(index, index + WATCH_BATCH).map((sourceId) => ({ sourceId, listingType: 'AUCTION' }))
    try {
      const body = await altQuery('UniversalWatcherCounts', WATCHERS, { input }, report)
      Object.assign(flags, parseWatcherFlags(body))
    } catch (error) {
      if (error instanceof UserFacingError && error.message === 'Sign in again to Alt.') throw error
      logSafe(error)
    }
  }
  return flags
}

async function fetchBoard(report: Report): Promise<Cache> {
  await sessionJwt(report)
  report({ id: 'load', label: 'Loading your Alt auction' })
  const [context, bids] = await Promise.all([
    altQuery('AltAuctionContext', AUCTION_CONTEXT, {}, report),
    altQuery('MyAuction', MY_AUCTION, {}, report)
  ])
  const cycles = parseActiveAuctionCycles(context)
  let lots = parseMyAuction(bids)
  const cycleIds = cycles.ids
  const inCycle = cycleIds.length > 0 ? lots.filter((lot) => cycleIds.includes(lot.auctionCycleId)) : []
  if (inCycle.length > 0) {
    const flags = await watchFlags(inCycle.map((lot) => lot.id), report)
    lots = applyWatcherFlags(lots, flags)
  }
  return { lots, cycleIds, auctionName: cycles.name }
}

function boardFrom(stored: Cache, reshuffle: boolean): AltSnapshot {
  if (stored.cycleIds.length === 0) return { status: 'empty', message: 'No Alt auction is live right now.' }
  const notes = readAltNotes()
  const eligible = watchingCandidates(
    stored.lots.filter((lot) => stored.cycleIds.includes(lot.auctionCycleId)),
    notes
  )
  const watchingIds = chooseWatchingIds(eligible, readWatchingSample(), reshuffle)
  saveWatchingSample(watchingIds)
  return buildAltBoard(
    stored.lots,
    notes,
    watchingIds,
    { ids: stored.cycleIds, name: stored.auctionName },
    altBuyNowPrices()
  )
}

export async function altBoard(refresh: boolean, reshuffleWatching: boolean, report: Report = quiet): Promise<AltSnapshot> {
  if (!hasStoredAltSession()) return { status: 'signed-out' }
  if (refresh || !cache) cache = await fetchBoard(report)
  if (refresh && cache.cycleIds.length > 0) {
    await refreshAltBuyNow(cache, report)
  }
  report({ id: 'prepare', label: 'Preparing your auction' })
  return boardFrom(cache, reshuffleWatching)
}

export async function updateAltItem(input: { id: string; marketPrice: number | null; placement: AltPlacement }): Promise<AltSnapshot> {
  if (!input.id) throw new UserFacingError('That bid could not be updated.')
  saveAltNote(input.id, { marketPrice: input.marketPrice, placement: input.placement })
  if (!hasStoredAltSession()) return { status: 'signed-out' }
  if (!cache) cache = await fetchBoard(quiet)
  return boardFrom(cache, false)
}

export async function toggleAltWatch(id: string, watching: boolean): Promise<AltSnapshot> {
  if (!id) throw new UserFacingError('That lot could not be updated on Alt.')
  if (!hasStoredAltSession()) return { status: 'signed-out' }
  if (!cache) cache = await fetchBoard(quiet)
  const lot = cache.lots.find((item) => item.id === id)
  if (!lot) throw new UserFacingError('That lot could not be updated on Alt.')
  if (lot.watching === watching) return boardFrom(cache, false)

  // Alt's schema spells this mutation "Unviersal".
  const body = await altQuery('ToggleUniversalWatchlist', TOGGLE_WATCH, { input: { listingType: 'AUCTION', sourceId: id } }, quiet, true)
  const result = parseWatchToggle(body)
  if (!result.ok) throw new UserFacingError(result.message)
  cache = {
    ...cache,
    lots: cache.lots.flatMap((item) => {
      if (item.id !== id) return [item]
      if (!result.watching && !item.hasBid) return []
      return [{ ...item, watching: result.watching }]
    })
  }
  return boardFrom(cache, false)
}

export function parseAltUpdate(input: unknown): { id: string; marketPrice: number | null; placement: AltPlacement } {
  if (typeof input !== 'object' || input === null) throw new UserFacingError('That bid could not be updated.')
  const record = input as Record<string, unknown>
  const id = typeof record.id === 'string' ? record.id.trim() : ''
  if (!id) throw new UserFacingError('That bid could not be updated.')
  const placement: AltPlacement = record.placement === 'pinned' || record.placement === 'hidden' ? record.placement : 'auto'
  if (typeof record.marketPrice === 'number') {
    const parsed = parseMarketPrice(String(record.marketPrice))
    if (!parsed.ok) throw new UserFacingError('Enter a market price greater than zero.')
    return { id, marketPrice: parsed.value, placement }
  }
  if (record.marketPrice != null) throw new UserFacingError('Enter a market price greater than zero.')
  return { id, marketPrice: null, placement }
}

export function parseAltWatch(input: unknown): { id: string; watching: boolean } {
  if (typeof input !== 'object' || input === null) throw new UserFacingError('That lot could not be updated on Alt.')
  const record = input as Record<string, unknown>
  const id = typeof record.id === 'string' ? record.id.trim() : ''
  if (!id || typeof record.watching !== 'boolean') throw new UserFacingError('That lot could not be updated on Alt.')
  return { id, watching: record.watching }
}

function chromeCookie(name: string, value: string): ChromeCookie {
  const expires = tokenExpiry(value)
  return expires ? { name, value, expires } : { name, value }
}

async function altChromeCookies(): Promise<ChromeCookie[]> {
  const jwt = await sessionJwt(quiet)
  const sessionToken = readStoredAltSession()
  if (!sessionToken) throw new UserFacingError('Sign in again to Alt.')
  return [chromeCookie(SESSION_COOKIE, sessionToken), chromeCookie(JWT_COOKIE, jwt)]
}

export async function openAltListing(url: string): Promise<void> {
  if (!isAltCardUrl(url)) throw new UserFacingError('That Alt listing could not be opened.')
  await openSignedInChrome(url, await altChromeCookies(), altChromeSite)
}

export async function openAltListingBesideResearch(url: string): Promise<void> {
  if (!isAltListingUrl(url)) throw new UserFacingError('That Alt listing could not be opened.')
  await openSignedInChrome(url, await altChromeCookies(), fanaticsChromeSite, { cookieSite: altChromeSite })
}

export function parseAltItemOpen(input: unknown): { url: string } {
  if (typeof input !== 'object' || input === null) throw new UserFacingError('That Alt listing could not be opened.')
  const url = typeof (input as { url?: unknown }).url === 'string' ? (input as { url: string }).url : ''
  if (!isAltListingUrl(url)) throw new UserFacingError('That Alt listing could not be opened.')
  return { url }
}

const PUBLIC_LISTING_CERT = `
  query PublicListing($id: ID!) {
    publicListing(id: $id) {
      publicListing {
        items {
          attributes {
            certNumber
            gradeNumber
            gradingCompany
          }
          asset { id }
        }
      }
    }
  }
`

const ASSET_BUY_NOW = `
  query Asset($id: ID!) {
    asset(id: $id) {
      activeListings {
        type
        listPrice
        items {
          attributes {
            gradeNumber
            gradingCompany
          }
        }
      }
    }
  }
`

const LIVE_EXTERNAL_BUY_NOW = `
  query AssetLiveExternalTransactions($id: ID!, $transactionsFilter: TransactionsFilter!) {
    asset(id: $id) {
      liveExternalTransactions(transactionsFilter: $transactionsFilter) {
        buyItNowPrice
      }
    }
  }
`

const BUY_NOW_GAP_MS = 300
let buyNowRefresh: Promise<void> | null = null
let lastBuyNowRequestAt = 0

async function paceBuyNowRequest(): Promise<void> {
  const wait = Math.max(0, BUY_NOW_GAP_MS - (Date.now() - lastBuyNowRequestAt))
  if (wait > 0) await delay(wait)
  lastBuyNowRequestAt = Date.now()
}

async function publicAltQuery(operationName: string, query: string, variables: Record<string, unknown>): Promise<unknown> {
  await paceBuyNowRequest()
  const response = await fetch(`${API_URL}/${operationName}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': BROWSER_UA,
      Origin: 'https://alt.xyz',
      Referer: 'https://alt.xyz/'
    },
    body: JSON.stringify({ operationName, query, variables }),
    signal: AbortSignal.timeout(12_000)
  })
  if (!response.ok) throw new Error('Alt public lookup failed.')
  return response.json().catch(() => null)
}

async function refreshAltBuyNow(stored: Cache, report: Report): Promise<void> {
  if (buyNowRefresh) return buyNowRefresh
  buyNowRefresh = refreshAltBuyNowNow(stored, report).finally(() => {
    buyNowRefresh = null
  })
  return buyNowRefresh
}

async function refreshAltBuyNowNow(stored: Cache, report: Report): Promise<void> {
  const lots = stored.lots.filter((lot) => stored.cycleIds.includes(lot.auctionCycleId))
  if (lots.length === 0) return

  const lotCache = readAltBuyNowLots()
  const cardCache = altBuyNowCacheCurrent() ? readAltBuyNowCards() : {}
  const cacheCurrent = altBuyNowCacheCurrent()
  const now = Date.now()
  const startedAt = now
  const stale = lots.filter((lot) => {
    const cached = lotCache[lot.id]
    return !cacheCurrent || !cached || !altBuyNowFresh(cached.checkedAt, now)
  })
  if (stale.length === 0) return

  report({ id: 'buynow', label: 'Checking lowest Alt buy-it-now prices' })
  const identified: { id: string; certNumber: string; grader: string | null; assetId: string | null; gradeKey: string | null }[] = []
  let checked = 0
  for (const lot of stale) {
    checked += 1
    report({ id: 'buynow', label: `Checking lowest Alt buy-it-now prices, ${checked} of ${stale.length}` })
    try {
      const identity = await identifyLotBuyNow(lot.id, lotCache)
      if (!identity) {
        lotCache[lot.id] = { certNumber: lot.id, grader: null, assetId: null, gradeKey: null, lowestBuyNow: null, checkedAt: Date.now() }
        saveAltBuyNowCache(lotCache, cardCache)
        continue
      }
      if (
        cacheCurrent &&
        identity.gradeKey &&
        cardCache[identity.gradeKey] &&
        altBuyNowFresh(cardCache[identity.gradeKey].checkedAt, Date.now())
      ) {
        lotCache[lot.id] = {
          ...identity,
          lowestBuyNow: cardCache[identity.gradeKey].lowestBuyNow,
          checkedAt: cardCache[identity.gradeKey].checkedAt
        }
        saveAltBuyNowCache(lotCache, cardCache)
        continue
      }
      identified.push({ id: lot.id, ...identity })
    } catch (error) {
      logSafe(error)
    }
  }

  const byAsset = new Map<string, typeof identified>()
  for (const lot of identified) {
    if (!lot.assetId || !lot.gradeKey) {
      lotCache[lot.id] = {
        certNumber: lot.certNumber,
        grader: lot.grader,
        assetId: lot.assetId,
        gradeKey: lot.gradeKey,
        lowestBuyNow: null,
        checkedAt: Date.now()
      }
      saveAltBuyNowCache(lotCache, cardCache)
      continue
    }
    const group = byAsset.get(lot.assetId) ?? []
    group.push(lot)
    byAsset.set(lot.assetId, group)
  }

  let assetsChecked = 0
  for (const [assetId, group] of byAsset) {
    assetsChecked += 1
    report({ id: 'buynow', label: `Checking lowest Alt buy-it-now prices, ${assetsChecked} of ${byAsset.size} cards` })
    try {
      const listings = parseAltActiveListings(await publicAltQuery('Asset', ASSET_BUY_NOW, { id: assetId }))
      if (!listings) continue
      const byGrade = new Map<string, typeof group>()
      for (const lot of group) {
        if (!lot.gradeKey) continue
        const gradeLots = byGrade.get(lot.gradeKey) ?? []
        gradeLots.push(lot)
        byGrade.set(lot.gradeKey, gradeLots)
      }
      for (const [gradeKey, gradeLots] of byGrade) {
        const parts = altGradeParts(gradeKey)
        if (!parts) continue
        const external = parseAltLiveExternalBuyNow(
          await publicAltQuery('AssetLiveExternalTransactions', LIVE_EXTERNAL_BUY_NOW, {
            id: assetId,
            transactionsFilter: { gradingCompany: parts.gradingCompany, gradeNumber: parts.gradeNumber }
          })
        )
        if (external === undefined) continue
        const lowestBuyNow = lowerAltBuyNow(lowestAltBuyNow(listings, parts.gradingCompany, parts.gradeNumber), external)
        const checkedAt = Date.now()
        for (const lot of gradeLots) {
          lotCache[lot.id] = {
            certNumber: lot.certNumber,
            grader: lot.grader,
            assetId: lot.assetId,
            gradeKey: lot.gradeKey,
            lowestBuyNow,
            checkedAt
          }
        }
        cardCache[gradeKey] = { lowestBuyNow, checkedAt }
        saveAltBuyNowCache(lotCache, cardCache)
      }
    } catch (error) {
      logSafe(error)
    }
  }

  const unfinished = lots.some((lot) => {
    const cached = lotCache[lot.id]
    return !cached || cached.checkedAt < startedAt
  })
  if (!unfinished) markAltBuyNowCacheCurrent()
}

async function identifyLotBuyNow(
  lotId: string,
  lotCache: Record<string, AltBuyNowLotCache>
): Promise<{ certNumber: string; grader: string | null; assetId: string | null; gradeKey: string | null } | null> {
  const cached = lotCache[lotId]
  if (cached?.certNumber && cached.gradeKey && cached.grader) {
    return { certNumber: cached.certNumber, grader: cached.grader, assetId: cached.assetId, gradeKey: cached.gradeKey }
  }
  const identity = parseAltPublicListingIdentity(await publicAltQuery('PublicListing', PUBLIC_LISTING_CERT, { id: lotId }))
  if (!identity) return null
  return {
    certNumber: identity.certNumber,
    grader: cardLadderGrader(identity.gradingCompany),
    assetId: identity.assetId,
    gradeKey: identity.gradeKey
  }
}

export async function resolveAltListingCert(url: string): Promise<AltListingCert | null> {
  const listingId = altListingIdFromUrl(url)
  if (!listingId) return null
  try {
    const response = await fetch(`${API_URL}/PublicListing`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': BROWSER_UA,
        Origin: 'https://alt.xyz',
        Referer: 'https://alt.xyz/'
      },
      body: JSON.stringify({ operationName: 'PublicListing', query: PUBLIC_LISTING_CERT, variables: { id: listingId } }),
      signal: AbortSignal.timeout(12_000)
    })
    if (!response.ok) return null
    return parseAltPublicListingCert(await response.json().catch(() => null))
  } catch (error) {
    logSafe(error)
    return null
  }
}

const CERT_QUERY = `
  query Cert($certNumber: String!) {
    cert(certNumber: $certNumber) {
      gradeNumber
      gradingCompany
      asset { id }
    }
  }
`

async function resolveAltCertUrl(certNumber: string): Promise<string> {
  try {
    const response = await fetch(`${API_URL}/Cert`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': BROWSER_UA,
        Origin: 'https://alt.xyz',
        Referer: 'https://alt.xyz/'
      },
      body: JSON.stringify({ operationName: 'Cert', query: CERT_QUERY, variables: { certNumber } }),
      signal: AbortSignal.timeout(12_000)
    })
    if (response.ok) {
      const cert = parseAltCert(await response.json().catch(() => null))
      if (cert) return altCertResearchUrl(cert.assetId, cert)
    }
  } catch (error) {
    logSafe(error)
  }
  return altCertSearchUrl(certNumber)
}

export async function openAltCertPage(certNumber: string): Promise<void> {
  const cert = normalizeGradeCert(certNumber)
  if (!cert) throw new UserFacingError('That Alt cert page could not be opened.')
  const url = await resolveAltCertUrl(cert)
  if (!isAltCertUrl(url)) throw new UserFacingError('That Alt cert page could not be opened.')

  if (hasStoredAltSession()) {
    const jwt = await sessionJwt(quiet)
    const sessionToken = readStoredAltSession()
    if (!sessionToken) throw new UserFacingError('Sign in again to Alt.')
    await openSignedInChrome(
      url,
      [chromeCookie(SESSION_COOKIE, sessionToken), chromeCookie(JWT_COOKIE, jwt)],
      fanaticsChromeSite,
      { cookieSite: altChromeSite }
    )
    return
  }

  await openSignedInChrome(url, [], fanaticsChromeSite, { cookieSite: altChromeSite, clearCookies: ALT_COOKIE_NAMES })
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

const AUTH_PATHS = ['/login', '/authenticate', '/mfa-challenge', '/mfa-setup', '/signup', '/email-confirm']

function authPage(url: string): boolean {
  try {
    const path = new URL(url).pathname
    return AUTH_PATHS.some((item) => path === item || path.startsWith(`${item}/`))
  } catch {
    return true
  }
}

async function clearLoginStorage(): Promise<void> {
  await altSession().clearStorageData()
}

async function runAltSignIn(report: Report): Promise<void> {
  await clearLoginStorage()
  const win = new BrowserWindow({
    width: 960,
    height: 760,
    title: 'Sign in to Alt',
    backgroundColor: '#f3eee6',
    autoHideMenuBar: true,
    webPreferences: {
      partition: PARTITION,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  signInWindow = win
  win.webContents.setUserAgent(BROWSER_UA)
  win.webContents.setWindowOpenHandler(() => ({
    action: 'allow',
    overrideBrowserWindowOptions: {
      webPreferences: {
        partition: PARTITION,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    }
  }))

  const signInState: { outcome: 'pending' | 'success' | 'cancel' } = { outcome: 'pending' }
  win.on('closed', () => {
    if (signInState.outcome === 'pending') signInState.outcome = 'cancel'
    if (signInWindow === win) signInWindow = null
  })

  report({ id: 'open', label: 'Opening Alt' })
  try {
    await win.loadURL(LOGIN_URL)
  } catch (error) {
    signInState.outcome = 'cancel'
    if (!win.isDestroyed()) win.close()
    logSafe(error)
    throw new UserFacingError('Alt could not be opened.')
  }

  report({ id: 'wait', label: 'Enter your email, then the code sent to your phone' })
  const deadline = Date.now() + 10 * 60_000
  let signedInPageSince = 0
  while (Date.now() < deadline) {
    if (signInState.outcome === 'cancel') throw new UserFacingError('Alt sign-in was canceled.')
    const sessionToken = (await pageCookie(win, SESSION_COOKIE)) ?? (await cookieValue(SESSION_COOKIE))
    const jwt = (await pageCookie(win, JWT_COOKIE)) ?? (await cookieValue(JWT_COOKIE))
    const stillSigningIn = win.isDestroyed() || authPage(win.webContents.getURL())
    if (sessionToken && sessionToken.length >= 20 && jwt && !tokenExpired(jwt) && !stillSigningIn) {
      if (!signedInPageSince) signedInPageSince = Date.now()
      if (Date.now() - signedInPageSince >= 1_500) {
        signInState.outcome = 'success'
        report({ id: 'save', label: 'Saving your Alt session' })
        await rememberSession(sessionToken, jwt)
        clearBidCache()
        if (!win.isDestroyed()) win.close()
        return
      }
    } else {
      signedInPageSince = 0
    }
    await delay(400)
  }

  signInState.outcome = 'cancel'
  if (!win.isDestroyed()) win.close()
  throw new UserFacingError('Alt sign-in timed out.')
}

export function signInToAlt(report: Report = quiet): Promise<void> {
  if (signInPromise) return Promise.reject(new UserFacingError('Alt sign-in is already in progress.'))
  signInPromise = runAltSignIn(report).finally(() => {
    signInPromise = null
  })
  return signInPromise
}

export async function signOutOfAlt(): Promise<void> {
  if (signInWindow && !signInWindow.isDestroyed()) signInWindow.close()
  clearSessionTokens()
}
