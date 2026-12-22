import { session } from 'electron'
import {
  calendarDay,
  psaCardUrl,
  vaultedDaysByCertFromCsv,
  type PsaSoldItem,
  type PsaVaultItem
} from '../shared/psaSelling'
import { UserFacingError, logSafe } from './errors'

const PARTITION = 'persist:psa-vault'
const TRPC = 'https://app.collectors.com/collection/api/trpc'
const EXPORT_URL = 'https://app.collectors.com/collection/api/download/export?format=csv'
const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

function psaSession() {
  return session.fromPartition(PARTITION)
}

function hexJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('hex')
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : typeof value === 'number' && Number.isFinite(value) ? String(value) : ''
}

function money(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.round(value * 100) / 100
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value.replace(/\$/g, '').replace(/,/g, '').trim())
    if (Number.isFinite(parsed)) return Math.round(parsed * 100) / 100
  }
  return null
}

function buildName(record: Record<string, unknown>): string {
  const year = text(record.collectibleYear)
  const setName = text(record.setName)
  const setNumber = text(record.setNumber)
  const subject = text(record.collectibleSubject)
  const variety = text(record.variety)
  const head = [year, setName].filter(Boolean).join(' ')
  const mid = setNumber ? `#${setNumber}` : ''
  const tail = [subject, variety && variety !== '-' ? variety : ''].filter(Boolean).join(' ')
  const name = [head, mid, tail].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim()
  return name || text(record.certNumber) || text(record.id)
}

export function parseCollectorsCollectible(raw: unknown): (PsaVaultItem & { ebayItemId: string | null; certNumber: string }) | null {
  if (!raw || typeof raw !== 'object') return null
  const record = raw as Record<string, unknown>
  // Collectors item id (e.g. 281224973) — not the cert number.
  const id = text(record.id)
  if (!id || !/^\d+$/.test(id)) return null
  const certNumber = text(record.certNumber)
  const marketplaceStatus = text(record.marketplaceStatus).toUpperCase()
  const listed = marketplaceStatus === 'LISTED'
  const listingPrice = listed
    ? money(record.marketplaceStartingPrice) ?? money(record.marketplacePrice)
    : money(record.marketplaceStartingPrice) ?? money(record.marketplacePrice)
  const ebayItemId = text(record.marketplaceRefId) || null
  const specId = typeof record.specId === 'number' && Number.isFinite(record.specId) ? record.specId : null
  const issuerCode = Number(record.gradingCompanyCode)
  return {
    id,
    certNumber,
    name: buildName(record),
    url: psaCardUrl(id),
    listingPrice: listed ? listingPrice : null,
    likes: null,
    // List API usually leaves userDateVaultedFrom null; dateAcquired is a weak fallback.
    vaultedDay:
      calendarDay(record.userDateVaultedFrom as string | number | null | undefined) ??
      calendarDay(record.dateAcquired as string | number | null | undefined),
    listed,
    ebayItemId,
    gradeValue: text(record.gradeValue) || null,
    gradingCompany: text(record.gradingCompany) || null,
    specId,
    certIssuer: Number.isFinite(issuerCode) && issuerCode > 0 ? issuerCode : null,
    costBasis: money(record.costBasis),
    listedAt: listingTimestamp(record.marketplaceAuctionStartDate)
  }
}

function listingTimestamp(value: unknown): number | null {
  if (typeof value !== 'string' || !value.trim()) return null
  const ms = Date.parse(value.trim())
  return Number.isFinite(ms) ? ms : null
}

export type CardLadderLookup = {
  certNumber: string
  certIssuer: number
  gradeValue: string
  specId: number
}

export function cardLadderLookup(item: PsaVaultItem): CardLadderLookup | null {
  const certNumber = item.certNumber?.trim() ?? ''
  const gradeValue = item.gradeValue?.trim() ?? ''
  // Collectors rejects a Card Ladder lookup that has no spec id, and one bad entry fails the whole batch.
  if (!certNumber || !gradeValue || item.specId == null) return null
  return {
    certNumber,
    certIssuer: item.certIssuer ?? 1,
    gradeValue,
    specId: item.specId
  }
}

export function parseCardLadderEstimates(body: unknown): Map<string, number> {
  const values = new Map<string, number>()
  const payload =
    body && typeof body === 'object' && 'result' in body
      ? (body as { result?: { data?: { json?: unknown } } }).result?.data?.json
      : Array.isArray(body)
        ? (body[0] as { result?: { data?: { json?: unknown } } } | undefined)?.result?.data?.json
        : body
  if (!Array.isArray(payload)) return values
  for (const entry of payload) {
    if (!entry || typeof entry !== 'object') continue
    const record = entry as Record<string, unknown>
    if (text(record.vendor).toUpperCase() !== 'CARDLADDER') continue
    const certNumber = text(record.certNumber)
    const value = money(record.estimatedValue)
    if (!certNumber || value === null) continue
    values.set(certNumber, value)
  }
  return values
}

const CARD_LADDER_BATCH = 20

async function fetchCardLadderBatch(lookups: CardLadderLookup[], accessToken: string): Promise<Map<string, number>> {
  const input = lookups.map((lookup) => ({
    certNumber: lookup.certNumber,
    certIssuer: lookup.certIssuer,
    gradeValue: lookup.gradeValue,
    specId: lookup.specId
  }))
  const url = `${TRPC}/pricing.cardLadderPriceEstimates?input=${encodeURIComponent(JSON.stringify(hexJson(input)))}`
  const response = await psaSession().fetch(url, {
    headers: {
      'User-Agent': BROWSER_UA,
      Accept: 'application/json',
      Authorization: `Bearer ${accessToken}`,
      Referer: 'https://app.collectors.com/collection/vaulted'
    },
    signal: AbortSignal.timeout(30_000)
  })
  if (!response.ok) throw new Error(`Card Ladder estimates could not be loaded (${response.status}).`)
  return parseCardLadderEstimates(await response.json())
}

export async function fetchCardLadderValues(
  items: readonly PsaVaultItem[],
  accessToken: string
): Promise<Map<string, number>> {
  const lookups: CardLadderLookup[] = []
  const seen = new Set<string>()
  for (const item of items) {
    const lookup = cardLadderLookup(item)
    if (!lookup) continue
    const key = `${lookup.certIssuer}:${lookup.certNumber}`
    if (seen.has(key)) continue
    seen.add(key)
    lookups.push(lookup)
  }
  const values = new Map<string, number>()
  for (let index = 0; index < lookups.length; index += CARD_LADDER_BATCH) {
    const batch = lookups.slice(index, index + CARD_LADDER_BATCH)
    try {
      const found = await fetchCardLadderBatch(batch, accessToken)
      for (const [cert, value] of found) values.set(cert, value)
    } catch (error) {
      logSafe(error)
      if (batch.length === 1) continue
      for (const lookup of batch) {
        try {
          const found = await fetchCardLadderBatch([lookup], accessToken)
          for (const [cert, value] of found) values.set(cert, value)
        } catch (itemError) {
          logSafe(itemError)
        }
      }
    }
  }
  return values
}

function trpcPayload(body: unknown): unknown {
  if (Array.isArray(body)) {
    return (body[0] as { result?: { data?: { json?: unknown } } } | undefined)?.result?.data?.json
  }
  if (body && typeof body === 'object' && 'result' in body) {
    return (body as { result?: { data?: { json?: unknown } } }).result?.data?.json
  }
  return body
}

/** PSA Partner Offer amount shown by Collectors, from offersV3.getTopOffer. */
export function parsePartnerOffer(body: unknown): number | null {
  const payload = trpcPayload(body)
  if (!payload || typeof payload !== 'object') return null
  const offer = (payload as { offer?: unknown }).offer
  if (!offer || typeof offer !== 'object') return null
  return money((offer as { sellerCost?: unknown }).sellerCost)
}

async function fetchPartnerOffer(collectibleId: string, accessToken: string): Promise<number | null> {
  const response = await psaSession().fetch(`${TRPC}/offersV3.getTopOffer?batch=1`, {
    method: 'POST',
    headers: {
      'User-Agent': BROWSER_UA,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
      Referer: 'https://app.collectors.com/collection/vaulted'
    },
    body: JSON.stringify({ 0: hexJson({ collectibleId: Number(collectibleId) }) }),
    signal: AbortSignal.timeout(30_000)
  })
  if (!response.ok) throw new Error(`PSA Partner Offer could not be loaded (${response.status}).`)
  return parsePartnerOffer(await response.json())
}

const PARTNER_OFFER_CONCURRENCY = 6

export async function fetchPartnerOffers(
  items: readonly PsaVaultItem[],
  accessToken: string
): Promise<Map<string, number | null>> {
  const ids = [...new Set(items.map((item) => item.id).filter((id) => /^\d+$/.test(id)))]
  const offers = new Map<string, number | null>()
  let next = 0
  async function worker(): Promise<void> {
    while (next < ids.length) {
      const id = ids[next++]
      if (!id) return
      try {
        offers.set(id, await fetchPartnerOffer(id, accessToken))
      } catch (error) {
        logSafe(error)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(PARTNER_OFFER_CONCURRENCY, ids.length) }, () => worker()))
  return offers
}

export function parseCollectorsSoldCollectible(raw: unknown): PsaSoldItem | null {
  if (!raw || typeof raw !== 'object') return null
  const record = raw as Record<string, unknown>
  const id = text(record.id)
  if (!id) return null
  const payment = record.marketplacePaymentStatus
  const issuerCode = Number(record.gradingCompanyCode)
  const status =
    payment === 2 || payment === '2' || text(payment).toUpperCase() === 'AWAITING_PAYOUT'
      ? 'Processing Payout'
      : text(record.marketplaceStatus) || text(payment)
  return {
    id,
    name: buildName(record),
    proceeds: money(record.marketplaceProceedAmount) ?? money(record.marketplacePrice),
    status,
    certNumber: text(record.certNumber) || null,
    listingPrice: money(record.marketplacePrice) ?? money(record.marketplaceStartingPrice),
    costBasis: money(record.costBasis),
    gradeValue: text(record.gradeValue) || null,
    gradingCompany: text(record.gradingCompany) || null,
    certIssuer: Number.isFinite(issuerCode) && issuerCode > 0 ? issuerCode : null
  }
}

type ListPage = {
  collectibles: unknown[]
  totalItems: number
  pageOffset: number
  pageSize: number
}

async function collectionListPage(input: Record<string, unknown>, accessToken: string): Promise<ListPage> {
  const url = `${TRPC}/collection.list?input=${encodeURIComponent(JSON.stringify(hexJson(input)))}`
  const response = await psaSession().fetch(url, {
    headers: {
      'User-Agent': BROWSER_UA,
      Accept: 'application/json',
      Authorization: `Bearer ${accessToken}`,
      Referer: 'https://app.collectors.com/collection/vaulted'
    },
    signal: AbortSignal.timeout(30_000)
  })
  if (response.status === 401 || response.status === 403) {
    throw new UserFacingError('Sign in again to PSA Vault.')
  }
  if (!response.ok) {
    throw new UserFacingError('PSA Vault collection could not be loaded. Try Refresh.')
  }
  const body = (await response.json()) as unknown
  const payload =
    body && typeof body === 'object' && 'result' in body
      ? ((body as { result?: { data?: { json?: unknown } } }).result?.data?.json as Record<string, unknown> | undefined)
      : Array.isArray(body)
        ? ((body[0] as { result?: { data?: { json?: unknown } } } | undefined)?.result?.data?.json as
            | Record<string, unknown>
            | undefined)
        : undefined
  if (!payload) return { collectibles: [], totalItems: 0, pageOffset: 0, pageSize: 0 }
  const collectibles = Array.isArray(payload.collectibles) ? payload.collectibles : []
  return {
    collectibles,
    totalItems: typeof payload.totalItems === 'number' ? payload.totalItems : collectibles.length,
    pageOffset: typeof payload.pageOffset === 'number' ? payload.pageOffset : 0,
    pageSize: typeof payload.pageSize === 'number' ? payload.pageSize : collectibles.length
  }
}

async function collectionListAll(
  input: Record<string, unknown>,
  accessToken: string,
  maxPages = 40
): Promise<unknown[]> {
  const pageSize = typeof input.pageSize === 'number' ? input.pageSize : 50
  const items: unknown[] = []
  for (let page = 0; page < maxPages; page++) {
    const result = await collectionListPage({ ...input, cursor: page, pageSize }, accessToken)
    items.push(...result.collectibles)
    if (items.length >= result.totalItems || result.collectibles.length === 0) break
  }
  return items
}

function isVaultedStatus(value: unknown): boolean {
  const status = text(value).toUpperCase().replace(/\s+/g, '_')
  return status === 'VAULTED'
}

/** Collectors UI “Vault Bound” — inbound to the vault, not listable yet. */
function isInboundStatus(value: unknown): boolean {
  const status = text(value).toUpperCase().replace(/\s+/g, '_')
  return status === 'SENDING' || status === 'VAULT_BOUND' || status === 'VAULTBOUND'
}

async function fetchVaultedDaysByCert(accessToken: string): Promise<Record<string, number>> {
  const response = await psaSession().fetch(EXPORT_URL, {
    headers: {
      'User-Agent': BROWSER_UA,
      Accept: 'text/csv,*/*',
      Authorization: `Bearer ${accessToken}`,
      Referer: 'https://app.collectors.com/collection/vaulted'
    },
    signal: AbortSignal.timeout(60_000)
  })
  if (!response.ok) throw new Error(`Collectors CSV export failed (${response.status}).`)
  const text = await response.text()
  if (!text.includes('Vaulted Date')) throw new Error('Collectors CSV export was missing vaulted dates.')
  return vaultedDaysByCertFromCsv(text)
}

export async function fetchPsaCollection(accessToken: string): Promise<{
  vaulted: Array<PsaVaultItem & { ebayItemId: string | null; certNumber: string }>
  listed: Array<PsaVaultItem & { ebayItemId: string | null; certNumber: string }>
  inbound: Array<PsaVaultItem & { ebayItemId: string | null; certNumber: string }>
  sold: PsaSoldItem[]
}> {
  // Vault status codes from Collectors: 0=SENDING/Vault Bound, 3=VAULTED, 9=VAULTED+listed.
  // CSV export carries Vaulted Date / Days Vaulted (missing from collection.list).
  const [vaultRaw, inboundRaw, listedRaw, soldRaw, vaultedDaysByCert] = await Promise.all([
    collectionListAll(
      {
        collectibleStatusFilters: ['ACTIVE'],
        vaultStatusFilters: [3, 9],
        filters: {},
        sortOrder: 'DESC',
        sortBy: ['ACQUIRED_DATE'],
        pageSize: 100
      },
      accessToken
    ),
    collectionListAll(
      {
        collectibleStatusFilters: ['ACTIVE'],
        vaultStatusFilters: [0],
        filters: {},
        sortOrder: 'DESC',
        sortBy: ['ACQUIRED_DATE'],
        pageSize: 100
      },
      accessToken
    ).catch((error) => {
      logSafe(error)
      return [] as unknown[]
    }),
    collectionListAll(
      {
        collectibleStatusFilters: ['ACTIVE'],
        listingStatusFilters: [4, 1, 6],
        listingTypeFilters: [1, 2],
        filters: {},
        sortOrder: 'DESC',
        sortBy: ['LISTING_DETAILS_CREATED_DATE'],
        pageSize: 100
      },
      accessToken
    ).catch((error) => {
      logSafe(error)
      return [] as unknown[]
    }),
    collectionListAll(
      {
        collectibleStatusFilters: ['SOLD'],
        listingPaymentStatusFilters: [2],
        filters: {},
        pageSize: 100
      },
      accessToken
    ).catch((error) => {
      logSafe(error)
      return [] as unknown[]
    }),
    fetchVaultedDaysByCert(accessToken).catch((error) => {
      logSafe(error)
      return {} as Record<string, number>
    })
  ])

  const byId = new Map<string, PsaVaultItem & { ebayItemId: string | null; certNumber: string }>()
  for (const raw of vaultRaw) {
    if (!raw || typeof raw !== 'object') continue
    const record = raw as Record<string, unknown>
    if (!isVaultedStatus(record.vaultStatus)) continue
    const item = parseCollectorsCollectible(raw)
    if (item) byId.set(item.id, item)
  }
  for (const raw of listedRaw) {
    const item = parseCollectorsCollectible(raw)
    if (!item) continue
    const existing = byId.get(item.id)
    if (existing) {
      byId.set(item.id, {
        ...existing,
        listed: true,
        listingPrice: item.listingPrice ?? existing.listingPrice,
        // Listed payload is source of truth for the live eBay id (do not keep a prior listing's id).
        ebayItemId: item.ebayItemId,
        url: item.url || existing.url,
        vaultedDay: existing.vaultedDay ?? item.vaultedDay,
        costBasis: existing.costBasis ?? item.costBasis ?? null,
        gradeValue: existing.gradeValue ?? item.gradeValue ?? null,
        gradingCompany: existing.gradingCompany ?? item.gradingCompany ?? null,
        certIssuer: existing.certIssuer ?? item.certIssuer ?? null,
        listedAt: item.listedAt ?? existing.listedAt ?? null
      })
    } else {
      byId.set(item.id, { ...item, listed: true })
    }
  }

  for (const item of byId.values()) {
    const fromCsv = item.certNumber ? vaultedDaysByCert[item.certNumber] : undefined
    if (typeof fromCsv === 'number') item.vaultedDay = fromCsv
  }

  const inbound: Array<PsaVaultItem & { ebayItemId: string | null; certNumber: string }> = []
  const seenInbound = new Set<string>()
  for (const raw of inboundRaw) {
    if (!raw || typeof raw !== 'object') continue
    const record = raw as Record<string, unknown>
    if (!isInboundStatus(record.vaultStatus)) continue
    const item = parseCollectorsCollectible(raw)
    if (!item || byId.has(item.id) || seenInbound.has(item.id)) continue
    seenInbound.add(item.id)
    inbound.push({ ...item, listed: false, listingPrice: null, ebayItemId: null, likes: null })
  }

  const [greenValues, partnerOffers] = await Promise.all([
    fetchCardLadderValues([...byId.values()], accessToken),
    fetchPartnerOffers([...byId.values()], accessToken)
  ])
  for (const item of byId.values()) {
    item.greenValue = item.certNumber ? greenValues.get(item.certNumber) ?? null : null
    item.partnerOffer = partnerOffers.get(item.id) ?? null
  }

  const vaulted = [...byId.values()]
  const listed = vaulted.filter((item) => item.listed)
  const sold = soldRaw.map(parseCollectorsSoldCollectible).filter((item): item is PsaSoldItem => item !== null)
  return { vaulted, listed, inbound, sold }
}
