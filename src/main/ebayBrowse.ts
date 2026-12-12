import { UserFacingError, logSafe } from './errors'
import { getEbayAccessToken } from './ebayAuth'
import { parseBrowseWatchCount } from '../shared/ebayWatchCountApi'

/** Thrown when Browse succeeds but watchCount is omitted (restricted field). */
export class EbayWatchCountUnavailableError extends Error {
  constructor() {
    super('eBay Browse API did not return watchCount (restricted without App Growth Check).')
    this.name = 'EbayWatchCountUnavailableError'
  }
}

export async function fetchEbayWatchCount(legacyItemId: string): Promise<number> {
  const itemId = legacyItemId.trim()
  if (!/^\d+$/.test(itemId)) throw new UserFacingError('That eBay item ID is invalid.')

  const accessToken = await getEbayAccessToken()
  const url = new URL('https://api.ebay.com/buy/browse/v1/item/get_item_by_legacy_id')
  url.searchParams.set('legacy_item_id', itemId)

  const response = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'X-EBAY-C-MARKETPLACE-ID': 'EBAY_US',
      Accept: 'application/json'
    },
    signal: AbortSignal.timeout(20_000)
  })

  const text = await response.text()
  if (!response.ok) {
    let message = `eBay Browse API failed (${response.status}).`
    try {
      const body = JSON.parse(text) as { errors?: { message?: string }[] }
      const first = body.errors?.[0]?.message
      if (first) message = first
    } catch {
      // keep status message
    }
    if (response.status === 401 || response.status === 403) {
      throw new UserFacingError('Sign in to the eBay API again.')
    }
    throw new UserFacingError(message)
  }

  try {
    const parsed = parseBrowseWatchCount(text)
    if (!parsed.available) throw new EbayWatchCountUnavailableError()
    return parsed.likes
  } catch (error) {
    if (error instanceof EbayWatchCountUnavailableError) throw error
    logSafe(error)
    throw new UserFacingError('eBay did not return a watch count for that listing.')
  }
}
