import { cardLadderGrader, normalizeGradeCert } from './certPages'
import { formatUsd } from './present'

export const ALT_PREMIUM_RATE = 1.2
export const WATCHING_SAMPLE_LIMIT = 30
export const ALT_BUY_NOW_TTL_MS = 24 * 60 * 60 * 1000

export type AltBidStatus = 'winning' | 'outbid' | 'watching'
export type AltPlacement = 'pinned' | 'hidden' | 'auto'
export type AltSectionId = 'pinned' | 'winning' | 'losing' | 'watching' | 'hidden'

export type AltNote = {
  marketPrice: number | null
  placement: AltPlacement
}

export type ParsedAltLot = {
  id: string
  name: string
  url: string
  status: AltBidStatus
  hasBid: boolean
  watching: boolean
  currentBid: number | null
  maxBid: number | null
  auctionCycleId: string
}

export type AltItem = {
  id: string
  name: string
  url: string
  status: AltBidStatus
  hasBid: boolean
  watching: boolean
  currentBid: number | null
  maxBid: number | null
  marketPrice: number | null
  placement: AltPlacement
  lowestBuyNow: number | null
}

export type AltSection = {
  id: AltSectionId
  title: string
  items: AltItem[]
  refresh: boolean
}

export type AltSnapshot =
  | {
      status: 'ready'
      auctionName: string | null
      winningCount: number
      outbidCount: number
      watchingCount: number
      winningCurrentTotal: number
      winningMaxTotal: number
      sections: AltSection[]
    }
  | { status: 'empty'; message: string }
  | { status: 'signed-out' }
  | { status: 'error'; message: string }

const SECTION_TITLES: { id: AltSectionId; title: string; refresh: boolean }[] = [
  { id: 'pinned', title: 'Pinned', refresh: false },
  { id: 'winning', title: 'Winning', refresh: false },
  { id: 'losing', title: 'Losing', refresh: false },
  { id: 'watching', title: 'Watching', refresh: true },
  { id: 'hidden', title: 'Hidden', refresh: false }
]

export function withAltPremium(amount: number): number {
  return Math.round(amount * ALT_PREMIUM_RATE * 100) / 100
}

export function altListingUrl(id: string): string {
  return `https://www.alt.xyz/liquid-auctions/select-listing?ids=${encodeURIComponent(id)}`
}

export function altMarketplaceUrl(id: string): string {
  return `https://www.alt.xyz/exchange/select-listing?ids=${encodeURIComponent(id)}`
}

export function altItemUrl(id: string): string {
  return `https://www.alt.xyz/item/${encodeURIComponent(id)}`
}

function altHost(url: URL): boolean {
  return url.protocol === 'https:' && (url.hostname === 'www.alt.xyz' || url.hostname === 'alt.xyz')
}

function listingPath(url: URL): boolean {
  return (
    (url.pathname === '/liquid-auctions/select-listing' || url.pathname === '/exchange/select-listing') &&
    url.searchParams.get('ids') !== null &&
    url.searchParams.get('ids') !== ''
  )
}

export function isAltListingUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return altHost(url) && listingPath(url)
  } catch {
    return false
  }
}

export function altListingIdFromUrl(value: string): string | null {
  if (!isAltListingUrl(value)) return null
  try {
    const listingId = new URL(value).searchParams.get('ids')?.trim() ?? ''
    return listingId || null
  } catch {
    return null
  }
}

export type AltListingCert = {
  certNumber: string
  grader: string | null
}

export type AltListingIdentity = {
  certNumber: string
  assetId: string | null
  gradingCompany: string | null
  gradeKey: string | null
}

export function altBuyNowFresh(checkedAt: number, now = Date.now()): boolean {
  return Number.isFinite(checkedAt) && now - checkedAt < ALT_BUY_NOW_TTL_MS
}

export function altCardGradeKey(assetId: string | null, gradingCompany: string | null, gradeNumber: string | null): string | null {
  const asset = assetId?.trim() ?? ''
  const company = gradingCompany?.trim().toUpperCase() ?? ''
  const grade = gradeNumber?.trim() ?? ''
  if (!asset || !company || !grade) return null
  return `${asset}|${company}|${grade}`
}

export function parseAltPublicListingCert(payload: unknown): AltListingCert | null {
  const identity = parseAltPublicListingIdentity(payload)
  if (!identity) return null
  return { certNumber: identity.certNumber, grader: cardLadderGrader(identity.gradingCompany) }
}

export function parseAltPublicListingIdentity(payload: unknown): AltListingIdentity | null {
  const data = recordOf(recordOf(payload)?.data)
  const listing = recordOf(recordOf(data?.publicListing)?.publicListing)
  const items = listing?.items
  if (!Array.isArray(items)) return null
  for (const item of items) {
    const record = recordOf(item)
    const attributes = recordOf(record?.attributes)
    const certNumber = normalizeGradeCert(typeof attributes?.certNumber === 'string' ? attributes.certNumber : null)
    if (!certNumber) continue
    const assetId = typeof recordOf(record?.asset)?.id === 'string' ? String(recordOf(record?.asset)?.id) : null
    const gradingCompany = typeof attributes?.gradingCompany === 'string' ? attributes.gradingCompany : null
    const gradeNumber =
      typeof attributes?.gradeNumber === 'string' || typeof attributes?.gradeNumber === 'number' ? String(attributes.gradeNumber) : null
    return { certNumber, assetId, gradingCompany, gradeKey: altCardGradeKey(assetId, gradingCompany, gradeNumber) }
  }
  return null
}

export function parseAltLowestBuyNow(payload: unknown): number | null {
  const data = recordOf(recordOf(payload)?.data)
  const cert = recordOf(data?.cert)
  const listing = recordOf(cert?.lowestPricePublicListing)
  return listingBuyNow(listing)
}

export function parseAltActiveListings(payload: unknown): { type: string; listPrice: number | null; gradingCompany: string | null; gradeNumber: string | null }[] | null {
  const asset = recordOf(recordOf(recordOf(payload)?.data)?.asset)
  if (!asset || !Array.isArray(asset.activeListings)) return null
  const listings: { type: string; listPrice: number | null; gradingCompany: string | null; gradeNumber: string | null }[] = []
  for (const row of asset.activeListings) {
    const listing = recordOf(row)
    if (!listing) continue
    const items = Array.isArray(listing.items) ? listing.items : []
    const attributes = recordOf(recordOf(items[0])?.attributes)
    listings.push({
      type: typeof listing.type === 'string' ? listing.type : '',
      listPrice: listingPrice(listing.listPrice),
      gradingCompany: typeof attributes?.gradingCompany === 'string' ? attributes.gradingCompany : null,
      gradeNumber:
        typeof attributes?.gradeNumber === 'string' || typeof attributes?.gradeNumber === 'number' ? String(attributes.gradeNumber) : null
    })
  }
  return listings
}

export function lowestAltBuyNow(
  listings: readonly { type: string; listPrice: number | null; gradingCompany: string | null; gradeNumber: string | null }[],
  gradingCompany: string | null,
  gradeNumber: string | null
): number | null {
  const company = gradingCompany?.trim().toUpperCase() ?? ''
  const grade = gradeNumber?.trim() ?? ''
  if (!company || !grade) return null
  let lowest: number | null = null
  for (const listing of listings) {
    if (listing.type !== 'LISTING' || listing.listPrice === null) continue
    if ((listing.gradingCompany?.trim().toUpperCase() ?? '') !== company) continue
    if (!sameAltGrade(listing.gradeNumber, grade)) continue
    if (lowest === null || listing.listPrice < lowest) lowest = listing.listPrice
  }
  return lowest
}

export function parseAltLiveExternalBuyNow(payload: unknown): number | null | undefined {
  const asset = recordOf(recordOf(recordOf(payload)?.data)?.asset)
  if (!asset || !Array.isArray(asset.liveExternalTransactions)) return undefined
  let lowest: number | null = null
  for (const row of asset.liveExternalTransactions) {
    const listing = recordOf(row)
    const price = listingPrice(listing?.buyItNowPrice)
    if (price === null) continue
    if (lowest === null || price < lowest) lowest = price
  }
  return lowest
}

export function lowerAltBuyNow(left: number | null, right: number | null): number | null {
  if (left === null) return right
  if (right === null) return left
  return Math.min(left, right)
}

export function altGradeParts(gradeKey: string | null): { gradingCompany: string; gradeNumber: string } | null {
  if (!gradeKey) return null
  const parts = gradeKey.split('|')
  if (parts.length !== 3 || !parts[1] || !parts[2]) return null
  return { gradingCompany: parts[1], gradeNumber: parts[2] }
}

function listingBuyNow(listing: Record<string, unknown> | null): number | null {
  if (!listing || listing.type !== 'LISTING') return null
  return listingPrice(listing.listPrice)
}

function listingPrice(value: unknown): number | null {
  const raw = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN
  if (!Number.isFinite(raw) || raw <= 0) return null
  return Math.round(raw * 100) / 100
}

function sameAltGrade(left: string | null, right: string): boolean {
  const a = left?.trim() ?? ''
  if (!a) return false
  const leftNumber = Number(a)
  const rightNumber = Number(right)
  if (Number.isFinite(leftNumber) && Number.isFinite(rightNumber)) return leftNumber === rightNumber
  return a.toUpperCase() === right.toUpperCase()
}

export function isAltCardUrl(value: string): boolean {
  try {
    const url = new URL(value)
    if (!altHost(url)) return false
    if (listingPath(url)) return true
    return url.pathname.startsWith('/item/') && url.pathname.length > '/item/'.length
  } catch {
    return false
  }
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function id(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return ''
}

function dollars(value: unknown): number | null {
  const raw = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : Number.NaN
  if (!Number.isFinite(raw) || raw <= 0) return null
  return raw
}

function bidStatus(value: unknown): AltBidStatus | null {
  if (value === 'WINNING') return 'winning'
  if (value === 'OUTBID') return 'outbid'
  if (value === 'WATCHING') return 'watching'
  return null
}

function premium(value: unknown): number | null {
  const amount = dollars(value)
  return amount === null ? null : withAltPremium(amount)
}

export function parseMyAuction(payload: unknown): ParsedAltLot[] {
  const rows = auctionRows(payload)
  const seen = new Set<string>()
  const lots: ParsedAltLot[] = []
  for (const row of rows) {
    if (typeof row !== 'object' || row === null) continue
    const record = row as Record<string, unknown>
    const listingId = id(record.listingId)
    const status = bidStatus(record.status)
    const details = typeof record.itemDetails === 'object' && record.itemDetails !== null ? (record.itemDetails as Record<string, unknown>) : null
    const name = details ? text(details.itemName) : ''
    if (!listingId || !name || !status || seen.has(listingId)) continue
    seen.add(listingId)
    const hasBid = status === 'winning' || status === 'outbid'
    lots.push({
      id: listingId,
      name,
      url: altListingUrl(listingId),
      status,
      hasBid,
      watching: status === 'watching',
      currentBid: premium(record.currentBid),
      maxBid: hasBid ? premium(record.userMaxBid) : null,
      auctionCycleId: id(record.auctionCycleId)
    })
  }
  return lots
}

function auctionRows(payload: unknown): unknown[] {
  if (typeof payload !== 'object' || payload === null) return []
  const data = (payload as { data?: unknown }).data
  if (typeof data !== 'object' || data === null) return []
  const rows = (data as { myAuction?: unknown }).myAuction
  return Array.isArray(rows) ? rows : []
}

const ACTIVE_CYCLE_STATES = new Set(['LIVE', 'ENDING_TODAY', 'ENDING_TOMORROW', 'IN_EXTENDED_BIDDING'])
const CYCLE_PRIORITY: Record<string, number> = {
  IN_EXTENDED_BIDDING: 0,
  ENDING_TODAY: 1,
  ENDING_TOMORROW: 2,
  LIVE: 3
}

function cyclePriority(state: string): number {
  if (!state) return CYCLE_PRIORITY.LIVE
  return CYCLE_PRIORITY[state] ?? 99
}

export function parseActiveAuctionCycles(payload: unknown): { ids: string[]; name: string | null } {
  if (typeof payload !== 'object' || payload === null) return { ids: [], name: null }
  const data = (payload as { data?: unknown }).data
  if (typeof data !== 'object' || data === null) return { ids: [], name: null }
  const rows = (data as { auctionCycles?: unknown }).auctionCycles
  if (!Array.isArray(rows)) return { ids: [], name: null }

  const cycles: { id: string; name: string | null; state: string; expiresAt: number }[] = []
  for (const row of rows) {
    const record = recordOf(row)
    if (!record) continue
    const cycleId = id(record.id)
    if (!cycleId) continue
    const state = text(record.state)
    if (state && !ACTIVE_CYCLE_STATES.has(state)) continue
    const expiresAt = Date.parse(text(record.expiresAt))
    cycles.push({
      id: cycleId,
      name: text(record.name) || null,
      state,
      expiresAt: Number.isFinite(expiresAt) ? expiresAt : Number.POSITIVE_INFINITY
    })
  }
  cycles.sort(
    (a, b) => cyclePriority(a.state) - cyclePriority(b.state) || a.expiresAt - b.expiresAt || a.id.localeCompare(b.id)
  )
  const current = cycles[0]
  return current ? { ids: [current.id], name: current.name } : { ids: [], name: null }
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null
}

export function parseWatcherFlags(payload: unknown): Record<string, boolean> {
  const flags: Record<string, boolean> = {}
  if (typeof payload !== 'object' || payload === null) return flags
  const data = (payload as { data?: unknown }).data
  if (typeof data !== 'object' || data === null) return flags
  const rows = (data as { universalWatcherCounts?: unknown }).universalWatcherCounts
  if (!Array.isArray(rows)) return flags
  for (const row of rows) {
    const record = recordOf(row)
    if (!record) continue
    const sourceId = id(record.sourceId)
    if (!sourceId || typeof record.watching !== 'boolean') continue
    flags[sourceId] = record.watching
  }
  return flags
}

export function applyWatcherFlags(lots: readonly ParsedAltLot[], flags: Record<string, boolean>): ParsedAltLot[] {
  return lots.map((lot) => (lot.id in flags ? { ...lot, watching: flags[lot.id] === true } : lot))
}

export function watchingCandidates(lots: readonly ParsedAltLot[], notes: Record<string, AltNote>): string[] {
  const cheapest = new Map<string, ParsedAltLot>()
  for (const lot of lots) {
    if (!lot.watching || lot.hasBid || placementOf(notes[lot.id]) !== 'auto') continue
    const existing = cheapest.get(lot.name)
    if (!existing || cheaperWatch(lot, existing)) cheapest.set(lot.name, lot)
  }
  return [...cheapest.values()].map((lot) => lot.id)
}

function cheaperWatch(a: ParsedAltLot, b: ParsedAltLot): boolean {
  if (a.currentBid === null && b.currentBid === null) return a.id < b.id
  if (a.currentBid === null) return false
  if (b.currentBid === null) return true
  if (a.currentBid !== b.currentBid) return a.currentBid < b.currentBid
  return a.id < b.id
}

function shuffleIds(ids: readonly string[], random: () => number): string[] {
  const pool = [...ids]
  for (let index = pool.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1))
    const current = pool[index]
    const swap = pool[swapIndex]
    if (current === undefined || swap === undefined) continue
    pool[index] = swap
    pool[swapIndex] = current
  }
  return pool
}

export function chooseWatchingIds(
  eligible: readonly string[],
  previous: readonly string[],
  refresh: boolean,
  random: () => number = Math.random
): string[] {
  const pool = [...new Set(eligible)]
  if (refresh || previous.length === 0) {
    return shuffleIds(pool, random).slice(0, WATCHING_SAMPLE_LIMIT)
  }
  const allowed = new Set(pool)
  const kept = previous.filter((id, index) => allowed.has(id) && previous.indexOf(id) === index)
  if (kept.length >= WATCHING_SAMPLE_LIMIT) {
    return kept.slice(0, WATCHING_SAMPLE_LIMIT)
  }
  const keptSet = new Set(kept)
  const extras = shuffleIds(
    pool.filter((id) => !keptSet.has(id)),
    random
  )
  return [...kept, ...extras].slice(0, WATCHING_SAMPLE_LIMIT)
}

export function parseStytchSession(payload: unknown): { sessionToken: string; sessionJwt: string } | null {
  const root = recordOf(payload)
  const nested = recordOf(root?.data)
  const source = nested?.session_token || nested?.session_jwt ? nested : root
  const sessionToken = text(source?.session_token)
  const sessionJwt = text(source?.session_jwt)
  if (!sessionToken || !sessionJwt) return null
  return { sessionToken, sessionJwt }
}

export function parseWatchToggle(payload: unknown): { ok: true; watching: boolean } | { ok: false; message: string } {
  const data = recordOf(recordOf(payload)?.data)
  const toggle = recordOf(data?.toggleUnviersalWatchlist)
  const result = recordOf(toggle?.result)
  if (typeof result?.watching === 'boolean') return { ok: true, watching: result.watching }
  const error = recordOf(toggle?.error)
  const message = text(error?.message)
  return { ok: false, message: message || 'That lot could not be updated on Alt.' }
}

function placementOf(note: AltNote | undefined): AltPlacement {
  return note?.placement === 'pinned' || note?.placement === 'hidden' ? note.placement : 'auto'
}

function rank(item: AltItem): number {
  return item.maxBid ?? item.currentBid ?? Number.NEGATIVE_INFINITY
}

function compareItems(a: AltItem, b: AltItem): number {
  const difference = rank(b) - rank(a)
  if (difference !== 0) return difference
  return a.name.localeCompare(b.name)
}

export function buildAltBoard(
  lots: readonly ParsedAltLot[],
  notes: Record<string, AltNote>,
  watchingIds: readonly string[],
  auction: { ids: readonly string[]; name: string | null },
  lowestBuyNow: Record<string, number | null> = {}
): AltSnapshot {
  const allowed = new Set(auction.ids)
  const current = allowed.size > 0 ? lots.filter((lot) => allowed.has(lot.auctionCycleId)) : [...lots]
  if (current.length === 0) {
    return { status: 'empty', message: 'No bids or watched lots in the current Alt auction.' }
  }

  const groups: Record<AltSectionId, AltItem[]> = { pinned: [], winning: [], losing: [], watching: [], hidden: [] }
  const byId = new Map<string, AltItem>()
  let winningCount = 0
  let outbidCount = 0
  let watchingCount = 0
  let winningCurrentTotal = 0
  let winningMaxTotal = 0

  for (const lot of current) {
    if (lot.watching) watchingCount += 1
    if (lot.status === 'winning') {
      winningCount += 1
      if (lot.currentBid !== null) winningCurrentTotal += lot.currentBid
      if (lot.maxBid !== null) winningMaxTotal += lot.maxBid
    } else if (lot.status === 'outbid') {
      outbidCount += 1
    }

    const note = notes[lot.id]
    const item: AltItem = {
      id: lot.id,
      name: lot.name,
      url: lot.url,
      status: lot.status,
      hasBid: lot.hasBid,
      watching: lot.watching,
      currentBid: lot.currentBid,
      maxBid: lot.maxBid,
      marketPrice: note?.marketPrice ?? null,
      placement: placementOf(note),
      lowestBuyNow: lot.id in lowestBuyNow ? lowestBuyNow[lot.id] ?? null : null
    }
    byId.set(item.id, item)
    if (item.placement === 'pinned') groups.pinned.push(item)
    else if (item.placement === 'hidden') groups.hidden.push(item)
    else if (item.status === 'winning') groups.winning.push(item)
    else if (item.status === 'outbid') groups.losing.push(item)
  }

  const sampled = new Set<string>()
  for (const id of watchingIds) {
    const item = byId.get(id)
    if (!item || item.placement !== 'auto' || !item.watching || item.hasBid || sampled.has(id)) continue
    sampled.add(id)
    groups.watching.push(item)
  }

  const unsampledWatching = watchingCandidates(current, notes).length > 0
  const sections = SECTION_TITLES.flatMap((section) => {
    const items = groups[section.id].sort(compareItems)
    if (items.length === 0 && !(section.id === 'watching' && unsampledWatching)) return []
    return [{ ...section, items }]
  })

  return {
    status: 'ready',
    auctionName: auction.name,
    winningCount,
    outbidCount,
    watchingCount,
    winningCurrentTotal: Math.round(winningCurrentTotal * 100) / 100,
    winningMaxTotal: Math.round(winningMaxTotal * 100) / 100,
    sections
  }
}

export function formatAltProfit(currentBid: number | null, maxBid: number | null, marketPrice: number): string {
  const reference = maxBid === null ? currentBid : currentBid === null ? maxBid : Math.max(currentBid, maxBid)
  if (reference === null) return ''
  const profit = marketPrice - reference
  const percent = (reference / marketPrice) * 100
  const percentText = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 }).format(percent)
  const signed = profit > 0 ? `+${formatUsd(profit)}` : formatUsd(profit)
  return `${signed} · ${percentText}% of market`
}
