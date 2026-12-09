export type EbayWatchParse = {
  /** Watcher count when found. */
  likes: number | null
  /** True when the item page itself loaded (not an error/challenge shell). */
  ready: boolean
}

/**
 * Parse eBay item watchers from page text/html.
 * Prefer counts tied to this item id — unscoped "watchCount" matches often hit
 * related-item widgets and produce a fake shared number (e.g. 23).
 *
 * Kept self-contained so it can be .toString()'d into Chrome Runtime.evaluate.
 */
export function parseEbayWatchCount(
  ebayItemId: string,
  text: string,
  html: string,
  title = '',
  href = ''
): EbayWatchParse {
  const id = ebayItemId.trim()
  const blob = title + '\n' + text
  const sorry =
    (/something went wrong on our end|security challenge|pardon our interruption|checking your browser before you access ebay/i.test(
      blob
    ) &&
      text.length < 4_000) ||
    /error page/i.test(title)
  const onItem =
    /ebay\.com\/itm\//i.test(href) || (id.length > 0 && href.includes(id)) || /\/itm\//i.test(href)
  const hasItemChrome =
    /Item specifics|About this item|Add to Watchlist|Add to watch list|Buy It Now|Place bid|Quantity:/i.test(
      text
    ) || /id=["']itemTitle["']|x-item-title|data-testid=["']x-item-title["']/i.test(html)

  if (sorry || !onItem) return { likes: null, ready: false }
  const ready = hasItemChrome

  let scoped: number | null = null
  if (id && html) {
    const anyIdPattern = /"(?:itemId|listingId)"\s*:\s*"?(\d+)"?/gi
    const countPattern = /"watchCount"\s*:\s*(\d+)/gi
    let best: { distance: number; value: number } | null = null
    for (const match of html.matchAll(countPattern)) {
      const index = match.index ?? 0
      const value = Number(match[1])
      if (!Number.isFinite(value) || value < 0) continue
      const start = Math.max(0, index - 350)
      const end = Math.min(html.length, index + match[0].length + 350)
      const window = html.slice(start, end)
      // Pair watchCount with the closest preceding itemId/listingId (same JSON object).
      // A following id is usually the next related card and caused false "23" likes.
      let nearestId: string | null = null
      let nearestDistance = Infinity
      anyIdPattern.lastIndex = 0
      for (const idMatch of window.matchAll(anyIdPattern)) {
        const idAt = start + (idMatch.index ?? 0)
        if (idAt > index) continue
        const distance = index - idAt
        if (distance < nearestDistance) {
          nearestDistance = distance
          nearestId = idMatch[1] ?? null
        }
      }
      if (nearestId !== id) continue
      if (!best || nearestDistance < best.distance) best = { distance: nearestDistance, value: Math.round(value) }
    }
    scoped = best?.value ?? null
  }
  if (scoped !== null) return { likes: scoped, ready: true }

  // Visible copy only — do not scan raw HTML JSON (related cards pollute it).
  const textPatterns = [
    /(\d+)\s*watchers?\b/i,
    /(\d+)\s*have this in (?:their )?watchlist/i,
    /(\d+)\s*people are watching/i,
    /watching\s*\((\d+)\)/i
  ]
  for (const pattern of textPatterns) {
    const match = text.match(pattern)
    if (!match) continue
    const value = Number(match[1])
    if (Number.isFinite(value) && value >= 0) return { likes: Math.round(value), ready: true }
  }

  return { likes: null, ready }
}
