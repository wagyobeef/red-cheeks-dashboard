import {
  buildGetMyeBayBuyingWatchListRequest,
  parseGetMyeBayBuyingWatchList,
  type EbayWatchItem
} from '../shared/ebayAuctions'
import {
  applyCachedCerts,
  buildGetItemCertRequest,
  chunkItemIds,
  isEbayCallLimitError,
  parseGetItemCert,
  uncachedCertIds,
  type EbayCertCache
} from '../shared/ebayCert'
import type { LoadStep } from '../shared/fanatics'
import { getEbayAccessToken, ebaySignedIn } from './ebayAuth'
import { readEbayCertCache, saveEbayCertCache } from './ebayCertStore'
import { UserFacingError, logSafe } from './errors'

const TRADING_URL = 'https://api.ebay.com/ws/api.dll'
const COMPAT_LEVEL = '1193'
/** ConditionDescriptors were added in Trading compatibility 1319. */
const GET_ITEM_COMPAT_LEVEL = '1451'
const SITE_ID = '0'

async function postTrading(callName: string, body: string, compatLevel = COMPAT_LEVEL): Promise<string> {
  const token = await getEbayAccessToken()
  const response = await fetch(TRADING_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'text/xml',
      'X-EBAY-API-CALL-NAME': callName,
      'X-EBAY-API-SITEID': SITE_ID,
      'X-EBAY-API-COMPATIBILITY-LEVEL': compatLevel,
      'X-EBAY-API-IAF-TOKEN': token
    },
    body,
    signal: AbortSignal.timeout(30_000)
  })
  const text = await response.text()
  if (!response.ok) {
    throw new UserFacingError(`eBay Trading API failed (HTTP ${response.status}).`)
  }
  return text
}

export async function fetchEbayWatchList(): Promise<EbayWatchItem[]> {
  if (!ebaySignedIn()) {
    throw new UserFacingError('Sign in to the eBay API to load your watchlist.')
  }

  const items: EbayWatchItem[] = []
  let page = 1
  let totalPages = 1

  while (page <= totalPages && page <= 10) {
    const xml = await postTrading('GetMyeBayBuying', buildGetMyeBayBuyingWatchListRequest(page, 200))
    try {
      items.push(...parseGetMyeBayBuyingWatchList(xml))
    } catch (error) {
      const message = error instanceof Error ? error.message : 'eBay watchlist could not be read.'
      throw new UserFacingError(message)
    }

    const pagesMatch = xml.match(/<TotalNumberOfPages>(\d+)<\/TotalNumberOfPages>/i)
    totalPages = pagesMatch ? Math.max(1, Number(pagesMatch[1])) : 1
    if (!Number.isFinite(totalPages)) totalPages = 1
    page += 1
  }

  const seen = new Set<string>()
  return items.filter((item) => {
    if (seen.has(item.id)) return false
    seen.add(item.id)
    return true
  })
}

async function fetchWatchCert(itemId: string): Promise<string | null> {
  const xml = await postTrading('GetItem', buildGetItemCertRequest(itemId), GET_ITEM_COMPAT_LEVEL)
  return parseGetItemCert(xml)
}

async function attachWatchCerts(
  items: EbayWatchItem[],
  report: (step: LoadStep) => void = () => {}
): Promise<EbayWatchItem[]> {
  if (items.length === 0) return items
  const cache = readEbayCertCache()
  const missing = uncachedCertIds(
    items.map((item) => item.id),
    cache
  )
  if (missing.length === 0) return applyCachedCerts(items, cache)

  report({ id: 'certs', label: 'Looking up watchlist certs' })
  await getEbayAccessToken()
  const found: EbayCertCache = {}
  let stop = false

  for (const batch of chunkItemIds(missing)) {
    if (stop) break
    const results = await Promise.all(
      batch.map(async (id) => {
        try {
          return { id, certNumber: await fetchWatchCert(id), ok: true as const }
        } catch (error) {
          logSafe(error)
          return { id, error, ok: false as const }
        }
      })
    )
    for (const result of results) {
      if (!result.ok) {
        if (isEbayCallLimitError(result.error)) stop = true
        continue
      }
      found[result.id] = result.certNumber
    }
  }

  if (Object.keys(found).length > 0) saveEbayCertCache(found)
  return applyCachedCerts(items, { ...cache, ...found })
}

export async function loadEbayWatchListSafe(
  report: (step: LoadStep) => void = () => {}
): Promise<{
  items: EbayWatchItem[]
  ebaySignedIn: boolean
  message: string | null
}> {
  if (!ebaySignedIn()) {
    return {
      items: [],
      ebaySignedIn: false,
      message: 'Sign in to the eBay API under PSA Selling to load your watchlist.'
    }
  }
  try {
    const items = await attachWatchCerts(await fetchEbayWatchList(), report)
    return { items, ebaySignedIn: true, message: null }
  } catch (error) {
    logSafe(error)
    const message =
      error instanceof UserFacingError
        ? error.message
        : 'eBay watchlist could not be loaded.'
    return { items: [], ebaySignedIn: true, message }
  }
}
