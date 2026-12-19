import {
  buildGetMyeBayBuyingWatchListRequest,
  parseGetMyeBayBuyingWatchList,
  type EbayWatchItem
} from '../shared/ebayAuctions'
import { getEbayAccessToken, ebaySignedIn } from './ebayAuth'
import { UserFacingError, logSafe } from './errors'

const TRADING_URL = 'https://api.ebay.com/ws/api.dll'
const COMPAT_LEVEL = '1193'
const SITE_ID = '0'

async function postTrading(callName: string, body: string): Promise<string> {
  const token = await getEbayAccessToken()
  const response = await fetch(TRADING_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'text/xml',
      'X-EBAY-API-CALL-NAME': callName,
      'X-EBAY-API-SITEID': SITE_ID,
      'X-EBAY-API-COMPATIBILITY-LEVEL': COMPAT_LEVEL,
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

export async function loadEbayWatchListSafe(): Promise<{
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
    const items = await fetchEbayWatchList()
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
