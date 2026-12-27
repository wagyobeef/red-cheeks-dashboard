export type EbaySnipeStatus = 'active' | 'won' | 'lost' | 'ended' | 'unknown'

export type EbaySnipe = {
  id: string
  name: string
  seller: string | null
  ebayUrl: string
  currentBid: number | null
  scheduledBid: number
  /** Seconds until auction end from Gixen's "Time to end" line; null if unknown. */
  remainingSeconds: number | null
  remainingLabel: string | null
  winning: boolean
  status: EbaySnipeStatus
  offset: string
  group: string
  username: string
  dbidid: string
  modifyAction: string
  deleteAction: string
  deleteFields: Record<string, string>
}

export type EbayWatchItem = {
  id: string
  name: string
  seller: string | null
  ebayUrl: string
  currentBid: number | null
  remainingSeconds: number | null
  remainingLabel: string | null
  endsAt: number | null
  listingType: string | null
  certNumber: string | null
}

export type EbayAuctionsSnapshot =
  | { status: 'signed-out' }
  | { status: 'empty'; message: string }
  | { status: 'error'; message: string }
  | {
      status: 'ready'
      winningCount: number
      winningTotal: number
      snipes: EbaySnipe[]
      watchlist: EbayWatchItem[]
      ebaySignedIn: boolean
      watchlistMessage: string | null
    }

export type ParsedGixenForm = {
  action: string
  method: string
  name: string
  fields: Record<string, string>
}

const EBAY_ITEM_URL = 'https://www.ebay.com/itm/'
const STATUS_RE = /Status\s*\(\s*main\s*\):\s*(?:<[^>]+>\s*)*([^<\n]+)/gi
const CURRENT_BID_RE = /Current bid:\s*(?:<[^>]+>\s*)*([\d.,]+(?:\s*\w*)?)/gi
/** Gixen often wraps the duration in the next cell/tag after the label. */
const TIME_TO_END_RE = /Time to end:\s*(?:<[^>]+>\s*)*([^<\n]+)/gi
const EDITITEMID_RE = /name=["']edititemid["'][^>]*value=["'](\d+)["']/gi
const GIXEN_API_ROW_RE = /(?:^|<br\s*\/?>)([^\n<]*\|#!#\|[^\n<]*)/gi
/** eBay item id inside a Gixen href (itm / ViewItem / viewbids). */
const ITEM_ID_HREF_RE =
  /(?:ebay\.com\/itm\/|ViewItem[^"'>\s]*item=|bfl\/viewbids\/)(\d{9,})/gi
/** Gixen title line: `ITEM NAME (by seller (feedback))` — seller is often a link. */
const TITLE_BY_SELLER_HTML_RE =
  /([^<>]{5,300}?)\(\s*by\s*<a\b[^>]*>([^<]+)<\/a>\s*(?:\((\d+)\))?\s*\)/gi
const TITLE_BY_SELLER_TEXT_RE =
  /([A-Za-z0-9#][^()]{5,240}?)\s*\(\s*by\s+([A-Za-z0-9._-]+)\s*(?:\((\d+)\))?\s*\)/gi
const TITLE_JUNK_PREFIX_RE =
  /^(?:.*?\b)?(?:S&H:\s*[\d.,]+\s*\w*|View Shipping Information|View Item Description|Bids:\s*\d+|Time to end:[^A-Za-z0-9#]*|color\s*:|background(?:-color)?\s*:|tr\.[a-z0-9_-]+\s*td)\s*/i

export function ebayItemUrl(itemId: string): string {
  return `${EBAY_ITEM_URL}${itemId}`
}

export function isEbayItemUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    if (!/(^|\.)ebay\./i.test(parsed.hostname)) return false
    return /\/itm\/\d+/.test(parsed.pathname) || parsed.searchParams.has('item')
  } catch {
    return false
  }
}

export function parseMoneyAmount(raw: string | null | undefined): number | null {
  if (raw == null) return null
  const cleaned = String(raw).replace(/[^0-9.\-]/g, '')
  if (!cleaned || cleaned === '.' || cleaned === '-' || cleaned === '.-') return null
  const value = Number(cleaned)
  return Number.isFinite(value) ? value : null
}

export function parseScheduledBid(raw: unknown): number | null {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0) return null
    return Math.round(raw * 100) / 100
  }
  if (typeof raw !== 'string') return null
  const value = parseMoneyAmount(raw.trim())
  if (value === null || value <= 0) return null
  return Math.round(value * 100) / 100
}

export function normalizeGixenStatus(raw: string | null | undefined): EbaySnipeStatus {
  if (!raw) return 'unknown'
  const upper = decodeEntities(String(raw))
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase()
  if (!upper) return 'unknown'
  if (/\bSCHEDULED\b/.test(upper) || /\bACTIVE\b/.test(upper)) return 'active'
  if (/\bWON\b/.test(upper)) return 'won'
  if (/\b(LOST|FAILED|OUTBID|UNDERBID)\b/.test(upper) || upper.includes('UNDER ')) return 'lost'
  return 'ended'
}

export function isCompetitiveSnipe(scheduledBid: number, currentBid: number | null): boolean {
  if (currentBid === null) return true
  return scheduledBid > currentBid
}

/** Winning = still-open snipe whose scheduled max is above the current price. */
export function isWinningSnipe(
  status: EbaySnipeStatus,
  scheduledBid: number,
  currentBid: number | null
): boolean {
  if (status === 'won' || status === 'lost' || status === 'ended') return false
  return isCompetitiveSnipe(scheduledBid, currentBid)
}

/** Parse Gixen's "Time to end: 1 d, 2 h, 15 m, 3 s" into total seconds. */
export function parseGixenTimeToEnd(raw: string | null | undefined): {
  seconds: number | null
  label: string | null
} {
  if (raw == null) return { seconds: null, label: null }
  const label = decodeEntities(String(raw))
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!label || /^(ended|n\/?a|-|—|nan(?:\s*s)?)$/i.test(label)) {
    return { seconds: null, label: null }
  }

  // Keep only the leading duration tokens so nearby title text cannot pollute the label.
  const durationOnly =
    label.match(
      /^((?:\d+\s*d(?:ays?)?\s*,?\s*)?(?:\d+\s*h(?:ours?)?\s*,?\s*)?(?:\d+\s*m(?:in(?:ute)?s?)?\s*,?\s*)?(?:\d+\s*s(?:ec(?:ond)?s?)?\s*)?)/i
    )?.[1]
      ?.replace(/,\s*$/, '')
      .trim() ?? ''

  if (!durationOnly) return { seconds: null, label: null }

  let seconds = 0
  let matched = false
  for (const [re, mult] of [
    [/(\d+)\s*d(?:ays?)?/gi, 86_400],
    [/(\d+)\s*h(?:ours?)?/gi, 3_600],
    [/(\d+)\s*m(?:in(?:ute)?s?)?/gi, 60],
    [/(\d+)\s*s(?:ec(?:ond)?s?)?/gi, 1]
  ] as const) {
    re.lastIndex = 0
    const hit = re.exec(durationOnly)
    if (!hit) continue
    const n = Number(hit[1])
    if (!Number.isFinite(n)) continue
    seconds += n * mult
    matched = true
  }
  return matched ? { seconds, label: durationOnly } : { seconds: null, label: null }
}

function formatSeconds(seconds: number): string {
  if (seconds < 0) return 'Ended'
  const d = Math.floor(seconds / 86_400)
  const h = Math.floor((seconds % 86_400) / 3_600)
  const m = Math.floor((seconds % 3_600) / 60)
  const s = Math.floor(seconds % 60)
  const parts: string[] = []
  if (d > 0) parts.push(`${d} d`)
  if (h > 0 || d > 0) parts.push(`${h} h`)
  if (m > 0 || h > 0 || d > 0) parts.push(`${m} m`)
  parts.push(`${s} s`)
  return parts.join(', ')
}

export function formatRemainingTime(
  seconds: number | null | undefined,
  label: string | null | undefined
): string {
  const parsed = parseGixenTimeToEnd(label)
  if (parsed.label) return parsed.label
  if (typeof seconds === 'number' && Number.isFinite(seconds)) return formatSeconds(seconds)
  return '—'
}

/** Gixen api.php listsnipesmain rows: tag|#!#|itemid|#!#|endtime|#!#|maxbid|#!#|... */
export function parseGixenApiEndTimes(text: string, nowSeconds = Math.floor(Date.now() / 1000)): Record<
  string,
  { seconds: number; label: string }
> {
  const result: Record<string, { seconds: number; label: string }> = {}
  GIXEN_API_ROW_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = GIXEN_API_ROW_RE.exec(text))) {
    const parts = (match[1] ?? '').split('|#!#|')
    const id = (parts[1] ?? '').trim()
    const endRaw = Number(parts[2])
    if (!/^\d{9,}$/.test(id) || !Number.isFinite(endRaw) || endRaw < 1_000_000_000) continue
    const seconds = Math.max(0, Math.floor(endRaw - nowSeconds))
    result[id] = { seconds, label: formatSeconds(seconds) }
  }
  return result
}

export function applyGixenEndTimes(
  snipes: EbaySnipe[],
  endTimes: Record<string, { seconds: number; label: string }>
): EbaySnipe[] {
  if (!Object.keys(endTimes).length) return snipes
  return snipes.map((snipe) => {
    const hit = endTimes[snipe.id]
    if (!hit) return snipe
    if (snipe.remainingSeconds !== null && Number.isFinite(snipe.remainingSeconds)) return snipe
    return { ...snipe, remainingSeconds: hit.seconds, remainingLabel: hit.label }
  })
}

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&apos;/gi, "'")
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function attrMap(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
  let match: RegExpExecArray | null
  while ((match = re.exec(tag))) {
    const name = match[1]?.toLowerCase()
    if (!name) continue
    attrs[name] = match[2] ?? match[3] ?? match[4] ?? ''
  }
  return attrs
}

/** Lightweight HTML form parser (browser-like defaults for selects). */
export function parseGixenForms(html: string): ParsedGixenForm[] {
  const forms: ParsedGixenForm[] = []
  let current: ParsedGixenForm | null = null
  let selectName: string | null = null
  let selectLocked = false

  const tagRe = /<\/?([a-zA-Z]+)([^>]*)>/g
  let match: RegExpExecArray | null
  while ((match = tagRe.exec(html))) {
    const full = match[0]
    const name = match[1]?.toLowerCase() ?? ''
    const closing = full.startsWith('</')
    const attrs = attrMap(match[2] ?? '')

    if (!closing && name === 'form') {
      current = {
        action: attrs.action ?? '',
        method: (attrs.method || 'post').toLowerCase(),
        name: attrs.name ?? '',
        fields: {}
      }
      forms.push(current)
      selectName = null
      selectLocked = false
      continue
    }
    if (!current) continue
    if (closing && name === 'form') {
      current = null
      selectName = null
      selectLocked = false
      continue
    }
    if (closing && name === 'select') {
      selectName = null
      selectLocked = false
      continue
    }
    if (closing) continue

    if (name === 'select') {
      const field = attrs.name
      if (field) {
        selectName = field
        selectLocked = false
        if (!(field in current.fields)) current.fields[field] = ''
      }
      continue
    }

    if (name === 'option' && selectName) {
      const value = attrs.value ?? ''
      if ('selected' in attrs) {
        current.fields[selectName] = value
        selectLocked = true
      } else if (!selectLocked && !current.fields[selectName]) {
        current.fields[selectName] = value
      }
      continue
    }

    if (name === 'input' || name === 'textarea') {
      const field = attrs.name
      if (!field) continue
      if ((attrs.type || '').toLowerCase() === 'submit') {
        if (!(field in current.fields)) current.fields[field] = attrs.value ?? ''
      } else {
        current.fields[field] = attrs.value ?? ''
      }
    }
  }

  return forms
}

function pairByProximity(html: string, markerRe: RegExp): Record<string, string> {
  const marks: Array<{ pos: number; value: string }> = []
  markerRe.lastIndex = 0
  let mark: RegExpExecArray | null
  while ((mark = markerRe.exec(html))) {
    marks.push({ pos: mark.index, value: (mark[1] ?? '').trim() })
  }

  const result: Record<string, string> = {}
  let mi = 0
  let current: string | null = null
  EDITITEMID_RE.lastIndex = 0
  let item: RegExpExecArray | null
  while ((item = EDITITEMID_RE.exec(html))) {
    const pos = item.index
    while (mi < marks.length && marks[mi]!.pos < pos) {
      current = marks[mi]!.value
      mi += 1
    }
    const id = item[1]
    if (id && current !== null && !(id in result)) result[id] = current
  }
  return result
}

export function parseGixenTitleLine(
  raw: string,
  itemId?: string
): { name: string; seller: string | null } | null {
  const cleaned = decodeEntities(raw).replace(/\s+/g, ' ').trim()
  if (!cleaned) return null

  const byMatch = cleaned.match(/^(.*)\(\s*by\s+(.+?)\s*(?:\((\d+)\))?\s*\)$/i)
  if (byMatch) {
    const name = scrubTitleName(byMatch[1] ?? '')
    const seller = (byMatch[2] ?? '').trim()
    if (isUsableTitle(name, itemId)) return { name, seller: seller || null }
  }

  const name = scrubTitleName(cleaned)
  if (isUsableTitle(name, itemId)) return { name, seller: null }
  return null
}

function scrubTitleName(raw: string): string {
  let name = raw.replace(/\s+/g, ' ').trim()
  // Drop leading snipe-row chrome that can sit in the same text node.
  for (let i = 0; i < 6; i += 1) {
    const next = name.replace(TITLE_JUNK_PREFIX_RE, '').trim()
    if (next === name) break
    name = next
  }
  // Prefer a year-led card title when junk is still glued on the front.
  const yearLed = name.match(/(?:^|.*?\s)((?:19|20)\d{2}\b.+)$/)
  if (yearLed?.[1] && /[A-Za-z]{3,}/.test(yearLed[1])) name = yearLed[1].trim()
  return name.trim()
}

function isUsableTitle(name: string, itemId?: string): boolean {
  if (!name || name.length < 8) return false
  if (/^\d{9,}$/.test(name)) return false
  if (itemId && name === itemId) return false
  if (!/[A-Za-z]{3,}/.test(name)) return false
  if (
    /^(edit|delete|update|modify|view item description|view shipping information|s&h:|bids:|time to|color:|background)/i.test(
      name
    )
  ) {
    return false
  }
  if (/\{[^}]*\}/.test(name) || /;\s*[a-z-]+\s*:/i.test(name)) return false
  return true
}

function metaFromChunk(
  chunk: string,
  itemId: string,
  pick: 'first' | 'last' = 'first'
): { name: string; seller: string | null } | null {
  let best: { name: string; seller: string | null } | null = null

  TITLE_BY_SELLER_HTML_RE.lastIndex = 0
  for (const hit of chunk.matchAll(TITLE_BY_SELLER_HTML_RE)) {
    const name = scrubTitleName(decodeEntities(hit[1] ?? ''))
    const seller = decodeEntities(hit[2] ?? '')
      .replace(/\s+/g, ' ')
      .trim()
    if (!isUsableTitle(name, itemId)) continue
    best = { name, seller: seller || null }
    if (pick === 'first') return best
  }
  if (best) return best

  const text = decodeEntities(chunk)
  TITLE_BY_SELLER_TEXT_RE.lastIndex = 0
  for (const hit of text.matchAll(TITLE_BY_SELLER_TEXT_RE)) {
    const parsed = parseGixenTitleLine(`${hit[1]}(by ${hit[2]}${hit[3] ? ` (${hit[3]})` : ''})`, itemId)
    if (!parsed) continue
    best = parsed
    if (pick === 'first') return best
  }
  if (best) return best

  // Last resort: a non-id ebay title link in this item's chunk.
  for (const link of chunk.matchAll(
    /<a[^>]+href=["'][^"']*(?:ebay\.com\/itm\/|ViewItem[^"']*item=)[^"']*["'][^>]*>([\s\S]*?)<\/a>/gi
  )) {
    const title = scrubTitleName(decodeEntities(link[1] ?? ''))
    if (!isUsableTitle(title, itemId)) continue
    best = { name: title, seller: null }
    if (pick === 'first') return best
  }
  return best
}

function editItemPositions(html: string): Array<{ id: string; index: number }> {
  const positions: Array<{ id: string; index: number }> = []
  EDITITEMID_RE.lastIndex = 0
  let item: RegExpExecArray | null
  while ((item = EDITITEMID_RE.exec(html))) {
    const id = item[1]
    if (id) positions.push({ id, index: item.index })
  }
  return positions
}

/**
 * Real Gixen desktop layout (per snipe):
 *   title (by seller) → time/current/status → edit form → delete form → next title…
 * So title/time/bid/status for item N live *before* edititemid N (after the previous
 * edit form). Reading the forward chunk steals the *next* snipe's title — wrong link + delete.
 */
function headerChunk(html: string, positions: Array<{ id: string; index: number }>, index: number): string {
  const current = positions[index]
  if (!current) return ''
  const start =
    index > 0 ? positions[index - 1]!.index : Math.max(0, current.index - 4_000)
  return html.slice(start, current.index)
}

function listingMetaByItem(html: string): Record<string, { name: string; seller: string | null }> {
  const result: Record<string, { name: string; seller: string | null }> = {}

  // Primary: bind each "(by seller)" title to the next eBay item-id href after it.
  // That matches Gixen's layout and cannot slip onto the neighboring edit form.
  const titles: Array<{ index: number; name: string; seller: string | null }> = []
  TITLE_BY_SELLER_HTML_RE.lastIndex = 0
  for (const hit of html.matchAll(TITLE_BY_SELLER_HTML_RE)) {
    const name = scrubTitleName(decodeEntities(hit[1] ?? ''))
    const seller = decodeEntities(hit[2] ?? '')
      .replace(/\s+/g, ' ')
      .trim()
    if (!isUsableTitle(name) || hit.index == null) continue
    titles.push({ index: hit.index, name, seller: seller || null })
  }

  const idHrefs: Array<{ index: number; id: string }> = []
  ITEM_ID_HREF_RE.lastIndex = 0
  for (const hit of html.matchAll(ITEM_ID_HREF_RE)) {
    const id = hit[1]
    if (!id || hit.index == null) continue
    idHrefs.push({ index: hit.index, id })
  }

  let hrefCursor = 0
  for (const title of titles) {
    while (hrefCursor < idHrefs.length && idHrefs[hrefCursor]!.index <= title.index) hrefCursor += 1
    const href = idHrefs[hrefCursor]
    if (!href || href.index - title.index > 2_000) continue
    if (!(href.id in result)) result[href.id] = { name: title.name, seller: title.seller }
  }

  // Fallback for any edititemid still missing a title.
  const positions = editItemPositions(html)
  for (let i = 0; i < positions.length; i += 1) {
    const current = positions[i]
    if (!current || current.id in result) continue
    const meta = metaFromChunk(headerChunk(html, positions, i), current.id, 'last')
    if (meta) result[current.id] = meta
  }
  return result
}

function extractTimeToEndRaw(chunk: string, pick: 'first' | 'last' = 'first'): string | null {
  TIME_TO_END_RE.lastIndex = 0
  let best: string | null = null
  let hit: RegExpExecArray | null
  while ((hit = TIME_TO_END_RE.exec(chunk))) {
    const value = hit[1]?.trim()
    if (!value) continue
    best = value
    if (pick === 'first') return best
  }
  if (best) return best

  // Fallback once tags are stripped (e.g. label and value in separate <td>s).
  const text = decodeEntities(chunk.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' '))
  const matches = [...text.matchAll(/Time to end:\s*([0-9]+(?:\s*[dhms][a-z]*\s*,?\s*)+)/gi)]
  if (matches.length === 0) return null
  const chosen = pick === 'last' ? matches[matches.length - 1] : matches[0]
  return chosen?.[1]?.trim() || null
}

function remainingByItem(html: string): Record<string, { seconds: number | null; label: string | null }> {
  const positions = editItemPositions(html)
  const result: Record<string, { seconds: number | null; label: string | null }> = {}
  for (let i = 0; i < positions.length; i += 1) {
    const current = positions[i]
    if (!current || current.id in result) continue
    const raw = extractTimeToEndRaw(headerChunk(html, positions, i), 'last')
    if (!raw) continue
    const parsed = parseGixenTimeToEnd(raw)
    if (parsed.seconds === null && !parsed.label) continue
    result[current.id] = parsed
  }
  return result
}

function extractFromHeader(
  html: string,
  positions: Array<{ id: string; index: number }>,
  index: number,
  markerRe: RegExp
): string | null {
  const chunk = headerChunk(html, positions, index)
  markerRe.lastIndex = 0
  let best: string | null = null
  let hit: RegExpExecArray | null
  while ((hit = markerRe.exec(chunk))) {
    const value = hit[1]?.trim()
    if (value) best = value
  }
  return best
}

function statusByItem(html: string): Record<string, string> {
  const positions = editItemPositions(html)
  const result: Record<string, string> = {}
  for (let i = 0; i < positions.length; i += 1) {
    const current = positions[i]
    if (!current || current.id in result) continue
    const raw = extractFromHeader(html, positions, i, STATUS_RE)
    if (raw) result[current.id] = raw
  }
  return result
}

function currentBidByItem(html: string): Record<string, string> {
  const positions = editItemPositions(html)
  const result: Record<string, string> = {}
  for (let i = 0; i < positions.length; i += 1) {
    const current = positions[i]
    if (!current || current.id in result) continue
    const raw = extractFromHeader(html, positions, i, CURRENT_BID_RE)
    if (raw) result[current.id] = raw
  }
  return result
}

function findDbididForm(forms: ParsedGixenForm[], itemId: string): ParsedGixenForm | null {
  for (let i = 0; i < forms.length; i += 1) {
    if (forms[i]?.fields.edititemid !== itemId) continue
    for (let j = i + 1; j < forms.length; j += 1) {
      const next = forms[j]
      if (!next) continue
      if ('dbidid' in next.fields && !('edititemid' in next.fields)) return next
    }
    break
  }
  return null
}

export function looksLoggedIntoGixen(html: string): boolean {
  if (!html) return false
  if (/could not log in|incorrect|invalid login/i.test(html)) return false
  return /name=["']newitemid["']/i.test(html) || /name=["']edititemid["']/i.test(html) || /Log\s*Out/i.test(html)
}

export function parseGixenSnipes(html: string): EbaySnipe[] {
  const forms = parseGixenForms(html)
  const statuses = { ...pairByProximity(html, STATUS_RE), ...statusByItem(html) }
  const currentBids = { ...pairByProximity(html, CURRENT_BID_RE), ...currentBidByItem(html) }
  const timesToEnd = remainingByItem(html)
  const meta = listingMetaByItem(html)
  const snipes: EbaySnipe[] = []
  const seen = new Set<string>()

  for (let i = 0; i < forms.length; i += 1) {
    const form = forms[i]
    const itemId = form?.fields.edititemid?.trim()
    if (!form || !itemId || seen.has(itemId)) continue
    seen.add(itemId)

    const scheduledBid = parseScheduledBid(form.fields.editmaxbid) ?? 0
    const currentBid = parseMoneyAmount(currentBids[itemId] ?? null)
    const status = normalizeGixenStatus(statuses[itemId] ?? null)
    const remaining = timesToEnd[itemId] ?? { seconds: null, label: null }
    const deleteForm = findDbididForm(forms, itemId)
    const winning = isWinningSnipe(status, scheduledBid, currentBid)
    const listing = meta[itemId]
    const comment = form.fields.editcomment?.trim() || ''

    snipes.push({
      id: itemId,
      name: listing?.name || (isUsableTitle(comment, itemId) ? comment : `eBay item ${itemId}`),
      seller: listing?.seller ?? null,
      ebayUrl: ebayItemUrl(itemId),
      currentBid,
      scheduledBid,
      remainingSeconds: remaining.seconds,
      remainingLabel: remaining.label,
      winning,
      status,
      offset: form.fields.editbidoffset ?? '',
      group: form.fields.editsnipegroup ?? '',
      username: form.fields.username ?? '',
      dbidid: deleteForm?.fields.dbidid ?? '',
      modifyAction: form.action || 'home_2.php',
      deleteAction: deleteForm?.action || form.action || 'home_2.php',
      deleteFields: deleteForm ? { ...deleteForm.fields } : {}
    })
  }

  return snipes
}

function sortByEndingSoonest<T extends { remainingSeconds: number | null; endsAt?: number | null }>(
  items: T[],
  tieBreak?: (a: T, b: T) => number
): T[] {
  return items.slice().sort((a, b) => {
    const aSec =
      a.remainingSeconds ??
      (a.endsAt != null ? Math.max(0, Math.floor((a.endsAt - Date.now()) / 1000)) : Number.POSITIVE_INFINITY)
    const bSec =
      b.remainingSeconds ??
      (b.endsAt != null ? Math.max(0, Math.floor((b.endsAt - Date.now()) / 1000)) : Number.POSITIVE_INFINITY)
    if (aSec !== bSec) return aSec - bSec
    return tieBreak ? tieBreak(a, b) : 0
  })
}

export function buildEbayAuctionsBoard(
  snipes: EbaySnipe[],
  watchlist: EbayWatchItem[] = [],
  options: { ebaySignedIn?: boolean; watchlistMessage?: string | null } = {}
): EbayAuctionsSnapshot {
  const active = snipes.filter((snipe) => snipe.status === 'active' || snipe.status === 'unknown')
  const listed = sortByEndingSoonest(active.length > 0 ? active : snipes, (a, b) => b.scheduledBid - a.scheduledBid)
  const snipeIds = new Set(listed.map((snipe) => snipe.id))
  const now = Date.now()
  const watches = sortByEndingSoonest(
    watchlist.filter((item) => {
      if (snipeIds.has(item.id)) return false
      if (item.remainingSeconds !== null && item.remainingSeconds <= 0) return false
      if (item.endsAt !== null && item.endsAt <= now) return false
      return true
    })
  )

  if (listed.length === 0 && watches.length === 0 && snipes.length === 0) {
    return { status: 'empty', message: 'No scheduled snipes on Gixen.' }
  }

  const winning = listed.filter((snipe) => snipe.winning)
  return {
    status: 'ready',
    winningCount: winning.length,
    winningTotal: winning.reduce((sum, snipe) => sum + snipe.scheduledBid, 0),
    snipes: listed,
    watchlist: watches,
    ebaySignedIn: options.ebaySignedIn ?? false,
    watchlistMessage: options.watchlistMessage ?? null
  }
}

export function parseEbaySnipeUpdate(input: unknown): { id: string; scheduledBid: number } {
  if (typeof input !== 'object' || input === null) throw new Error('Invalid snipe update.')
  const record = input as { id?: unknown; scheduledBid?: unknown }
  const id = typeof record.id === 'string' ? record.id.trim() : ''
  if (!/^\d{9,}$/.test(id)) throw new Error('That snipe could not be updated.')
  const scheduledBid = parseScheduledBid(record.scheduledBid)
  if (scheduledBid === null) throw new Error('Enter a scheduled bid greater than 0.')
  return { id, scheduledBid }
}

export function parseEbaySnipeCreate(input: unknown): { id: string; scheduledBid: number } {
  if (typeof input !== 'object' || input === null) throw new Error('Invalid snipe create.')
  const record = input as { id?: unknown; scheduledBid?: unknown }
  const id = typeof record.id === 'string' ? record.id.trim() : ''
  if (!/^\d{9,}$/.test(id)) throw new Error('That watchlist item could not be scheduled.')
  const scheduledBid = parseScheduledBid(record.scheduledBid)
  if (scheduledBid === null) throw new Error('Enter a scheduled bid greater than 0.')
  return { id, scheduledBid }
}

export function parseEbaySnipeDelete(input: unknown): { id: string } {
  if (typeof input !== 'object' || input === null) throw new Error('Invalid snipe delete.')
  const id = typeof (input as { id?: unknown }).id === 'string' ? (input as { id: string }).id.trim() : ''
  if (!/^\d{9,}$/.test(id)) throw new Error('That snipe could not be deleted.')
  return { id }
}

export function buildGixenUpdatePayload(snipe: EbaySnipe, scheduledBid: number): Record<string, string> {
  const bid = scheduledBid.toFixed(2)
  return {
    newitemid: snipe.id,
    newmaxbid: bid,
    newbidoffset: snipe.offset,
    newbidoffsetmirror: snipe.offset,
    newsnipegroup: snipe.group || '0',
    username: snipe.username,
    dbidid: snipe.dbidid,
    ismodified: '1'
  }
}

export function buildGixenCreatePayload(input: {
  id: string
  scheduledBid: number
  username: string
  offset?: string
  group?: string
}): Record<string, string> {
  const bid = input.scheduledBid.toFixed(2)
  const offset = input.offset || '6'
  return {
    newitemid: input.id,
    newmaxbid: bid,
    newsnipegroup: input.group || '0',
    newbidoffset: offset,
    newbidoffsetmirror: offset,
    username: input.username
  }
}

export function buildGetMyeBayBuyingWatchListRequest(page = 1, entriesPerPage = 200): string {
  const pageNumber = Math.max(1, Math.floor(page))
  const perPage = Math.min(200, Math.max(1, Math.floor(entriesPerPage)))
  return (
    '<?xml version="1.0" encoding="utf-8"?>' +
    '<GetMyeBayBuyingRequest xmlns="urn:ebay:apis:eBLBaseComponents">' +
    '<ErrorLanguage>en_US</ErrorLanguage>' +
    '<WarningLevel>High</WarningLevel>' +
    '<WatchList>' +
    '<Include>true</Include>' +
    '<Sort>TimeLeft</Sort>' +
    '<Pagination>' +
    `<EntriesPerPage>${perPage}</EntriesPerPage>` +
    `<PageNumber>${pageNumber}</PageNumber>` +
    '</Pagination>' +
    '</WatchList>' +
    '</GetMyeBayBuyingRequest>'
  )
}

/** Parse ISO-8601 durations like P2DT3H4M5S from Trading TimeLeft. */
export function parseEbayTimeLeft(raw: string | null | undefined): {
  seconds: number | null
  label: string | null
} {
  if (!raw) return { seconds: null, label: null }
  const text = String(raw).trim().toUpperCase()
  if (!text) return { seconds: null, label: null }
  const match = text.match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/)
  if (!match) return { seconds: null, label: null }
  const days = Number(match[1] ?? 0)
  const hours = Number(match[2] ?? 0)
  const minutes = Number(match[3] ?? 0)
  const secs = Number(match[4] ?? 0)
  const seconds = days * 86_400 + hours * 3_600 + minutes * 60 + secs
  if (!Number.isFinite(seconds)) return { seconds: null, label: null }
  return { seconds, label: formatRemainingTime(seconds, null) }
}

function xmlTag(block: string, tag: string): string | null {
  const match = block.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i'))
  return match?.[1]?.trim() ?? null
}

function xmlAttrTag(block: string, tag: string): string | null {
  const match = block.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([^<]*)</${tag}>`, 'i'))
  return match?.[1]?.trim() ?? null
}

const AUCTION_LISTING_TYPES = new Set(['chinese', 'auction'])

export function parseGetMyeBayBuyingWatchList(xml: string, now = Date.now()): EbayWatchItem[] {
  const ack = xmlTag(xml, 'Ack')?.toLowerCase()
  if (ack === 'failure' || ack === 'partialfailure') {
    const message =
      xmlTag(xml, 'LongMessage') || xmlTag(xml, 'ShortMessage') || 'eBay GetMyeBayBuying failed.'
    throw new Error(message)
  }

  const watchList = xmlTag(xml, 'WatchList') ?? ''
  const items: EbayWatchItem[] = []
  const itemRe = /<Item>([\s\S]*?)<\/Item>/gi
  let itemMatch: RegExpExecArray | null
  while ((itemMatch = itemRe.exec(watchList))) {
    const block = itemMatch[1] ?? ''
    const id = xmlAttrTag(block, 'ItemID')?.trim() ?? ''
    if (!/^\d{9,}$/.test(id)) continue

    const listingType = xmlAttrTag(block, 'ListingType')
    if (listingType && !AUCTION_LISTING_TYPES.has(listingType.toLowerCase())) continue

    const title = decodeEntities(xmlTag(block, 'Title') ?? '').replace(/\s+/g, ' ').trim()
    const sellerBlock = xmlTag(block, 'Seller') ?? ''
    const seller =
      decodeEntities(xmlAttrTag(sellerBlock, 'UserID') ?? xmlAttrTag(block, 'SellerUserID') ?? '')
        .replace(/\s+/g, ' ')
        .trim() || null
    const selling = xmlTag(block, 'SellingStatus') ?? ''
    const currentBid = parseMoneyAmount(xmlAttrTag(selling, 'CurrentPrice') ?? xmlAttrTag(block, 'BuyItNowPrice'))
    const endRaw = xmlAttrTag(xmlTag(block, 'ListingDetails') ?? '', 'EndTime') ?? xmlAttrTag(block, 'EndTime')
    const endsAtMs = endRaw ? Date.parse(endRaw) : Number.NaN
    const endsAt = Number.isFinite(endsAtMs) ? endsAtMs : null
    const timeLeft = parseEbayTimeLeft(xmlAttrTag(block, 'TimeLeft'))
    let remainingSeconds = timeLeft.seconds
    if (remainingSeconds === null && endsAt !== null) {
      remainingSeconds = Math.max(0, Math.floor((endsAt - now) / 1000))
    }
    const remainingLabel =
      timeLeft.label ?? (remainingSeconds !== null ? formatRemainingTime(remainingSeconds, null) : null)

    // Watchlist still returns ended auctions (TimeLeft PT0S). Keep only live ones.
    const endedByTime = remainingSeconds !== null && remainingSeconds <= 0
    const endedByClock = endsAt !== null && endsAt <= now
    if (endedByTime || endedByClock) continue

    items.push({
      id,
      name: title || `eBay item ${id}`,
      seller,
      ebayUrl: ebayItemUrl(id),
      currentBid,
      remainingSeconds,
      remainingLabel,
      endsAt,
      listingType,
      certNumber: null
    })
  }

  return items
}
