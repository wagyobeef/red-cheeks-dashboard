export const EBAY_LIKES_STALE_MS = 6 * 60 * 60 * 1000
export const EBAY_LIKES_INTERVAL_MS = 10_000

export function isEbayLikesDue(updatedAt: number, now = Date.now()): boolean {
  if (!Number.isFinite(updatedAt) || updatedAt <= 0) return true
  return now - updatedAt >= EBAY_LIKES_STALE_MS
}

export type BrowseWatchCountResult =
  | { available: true; likes: number }
  | { available: false; likes: null }

/**
 * Parse watchCount from Browse API JSON.
 * Missing field means the app is not approved for Watch Count (restricted) — not zero.
 */
export function parseBrowseWatchCount(body: string | unknown): BrowseWatchCountResult {
  const data = typeof body === 'string' ? (JSON.parse(body) as unknown) : body
  if (typeof data !== 'object' || data === null) return { available: false, likes: null }
  if (!Object.prototype.hasOwnProperty.call(data, 'watchCount')) {
    return { available: false, likes: null }
  }
  const watchCount = (data as { watchCount?: unknown }).watchCount
  if (watchCount === null || watchCount === undefined) return { available: true, likes: 0 }
  if (typeof watchCount !== 'number' || !Number.isFinite(watchCount) || watchCount < 0) {
    return { available: false, likes: null }
  }
  return { available: true, likes: Math.round(watchCount) }
}

/** Parse WatchCount from a Trading API GetItem XML response. Missing → 0. */
export function parseGetItemWatchCount(xml: string): number {
  const fault =
    xml.match(/<LongMessage>([^<]*)<\/LongMessage>/i) ?? xml.match(/<ShortMessage>([^<]*)<\/ShortMessage>/i)
  const ack = xml.match(/<Ack>([^<]*)<\/Ack>/i)?.[1]?.trim().toLowerCase()
  if (ack === 'failure' || ack === 'partialfailure') {
    const message = fault?.[1]?.trim() || 'eBay GetItem failed.'
    throw new Error(message)
  }
  const match = xml.match(/<WatchCount>(\d+)<\/WatchCount>/i)
  if (!match) return 0
  const value = Number(match[1])
  if (!Number.isFinite(value) || value < 0) return 0
  return Math.round(value)
}

export function buildGetItemWatchCountRequest(itemId: string): string {
  const id = itemId.trim()
  return (
    '<?xml version="1.0" encoding="utf-8"?>' +
    '<GetItemRequest xmlns="urn:ebay:apis:eBLBaseComponents">' +
    `<ItemID>${escapeXml(id)}</ItemID>` +
    '<IncludeWatchCount>true</IncludeWatchCount>' +
    '</GetItemRequest>'
  )
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

export type LikesScheduleTarget = { id: string; ebayItemId: string }

/**
 * Prefer one retry-queue item on odd ticks so a failing listing cannot starve the rest.
 * Otherwise pick the oldest due listing (updatedAt older than 6h or never updated).
 */
export function pickNextLikesTarget(
  queue: LikesScheduleTarget[],
  likesById: Record<string, { updatedAt?: number } | undefined>,
  retryIds: string[],
  tickIndex: number,
  now = Date.now()
): { target: LikesScheduleTarget; fromRetry: boolean } | null {
  const byId = new Map(queue.map((item) => [item.id, item]))
  const inRetry = new Set(retryIds)

  if (retryIds.length > 0 && tickIndex % 2 === 1) {
    while (retryIds.length > 0) {
      const id = retryIds.shift()!
      const target = byId.get(id)
      if (target) return { target, fromRetry: true }
    }
  }

  // Skip retry-queue ids so a failing listing cannot starve fresher due work.
  const due = queue
    .filter((item) => !inRetry.has(item.id) && isEbayLikesDue(likesById[item.id]?.updatedAt ?? 0, now))
    .sort((a, b) => {
      const aAt = likesById[a.id]?.updatedAt ?? 0
      const bAt = likesById[b.id]?.updatedAt ?? 0
      if (aAt !== bAt) return aAt - bAt
      return a.id.localeCompare(b.id)
    })

  if (due[0]) return { target: due[0], fromRetry: false }

  if (retryIds.length > 0) {
    while (retryIds.length > 0) {
      const id = retryIds.shift()!
      const target = byId.get(id)
      if (target) return { target, fromRetry: true }
    }
  }

  return null
}
