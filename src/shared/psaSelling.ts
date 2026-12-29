import { cardLadderGrader } from './certPages'

export type PsaPurchaseNote = {
  purchasePrice: number | null
  /** True when the user cleared a purchase price, so a PSA cost should not fill it again. */
  cleared?: boolean
}

export type PsaVaultItem = {
  id: string
  name: string
  url: string
  listingPrice: number | null
  likes: number | null
  vaultedDay: number | null
  listed: boolean
  ebayItemId?: string | null
  certNumber?: string | null
  likesUpdatedAt?: number | null
  greenValue?: number | null
  partnerOffer?: number | null
  views24h?: number | null
  totalWatchers?: number | null
  watchers1d?: number | null
  watchers7d?: number | null
  gradeValue?: string | null
  specId?: number | null
  certIssuer?: number | null
  gradingCompany?: string | null
  /** Cost PSA attached to the item, such as a purchase from the PSA eBay store. */
  costBasis?: number | null
  /** Listing start time reported by PSA, in milliseconds. */
  listedAt?: number | null
}

export type PsaSoldItem = {
  id: string
  name: string
  proceeds: number | null
  status: string
  certNumber?: string | null
  /** Sale / listing price at which the card sold. */
  listingPrice?: number | null
  costBasis?: number | null
  gradeValue?: string | null
  gradingCompany?: string | null
  certIssuer?: number | null
}

export type PsaVaultedCard = {
  id: string
  name: string
  url: string
  purchasePrice: number | null
  greenValue: number | null
  listingPrice: number | null
  projectedPayout: number | null
  margin: number | null
  views24h: number | null
  totalWatchers: number | null
  watchers1d: number | null
  watchers7d: number | null
  partnerOffer: number | null
  likes: number | null
  vaultedDay: number | null
  daysVaulted: number | null
  daysListed: number | null
  listed: boolean
  ebayItemId: string | null
  certNumber: string | null
  grader: string | null
  likesUpdatedAt: number | null
  /** Listing start time reported by PSA, in milliseconds. */
  listedAt?: number | null
}

/** Cards inbound to the vault (Collectors “Vault Bound” / SENDING) — not listable yet. */
export type PsaInboundCard = {
  id: string
  name: string
  url: string
  purchasePrice: number | null
  certNumber: string | null
  grader: string | null
}

/** Cards with Sold Status “Processing Payout”. */
export type PsaPendingSale = {
  id: string
  name: string
  url: string
  purchasePrice: number | null
  listingPrice: number | null
  payout: number | null
  margin: number | null
  certNumber: string | null
  grader: string | null
}

export type PsaSellingSnapshot =
  | {
      status: 'ready'
      reportedCost: number
      cardCount: number
      pendingSalesTotal: number
      likesUpdatedAt: number | null
      compsRequestsThisMonth: number
      compsUpdatedAt: number | null
      compsApiKeySaved: boolean
      compsError: string | null
      vaulted: PsaVaultedCard[]
      inbound: PsaInboundCard[]
      pending: PsaPendingSale[]
    }
  | { status: 'empty'; message: string }
  | { status: 'signed-out' }
  | { status: 'error'; message: string }

/** PSA eBay consignment fee on a listing/sale price. */
export function psaConsignmentFee(salePrice: number): number {
  if (!(salePrice > 0)) return 0
  let fee: number
  if (salePrice < 100) fee = salePrice * 0.13 + 3
  else if (salePrice < 500) fee = salePrice * 0.13
  else if (salePrice < 1000) fee = salePrice * 0.12
  else if (salePrice < 2500) fee = salePrice * 0.1
  else if (salePrice < 5000) fee = salePrice * 0.09
  else if (salePrice < 20000) fee = salePrice * 0.07
  else fee = salePrice * 0.05
  return Math.round(Math.max(fee, 3) * 100) / 100
}

export function psaProjectedPayout(listingPrice: number | null): number | null {
  if (listingPrice === null || !(listingPrice > 0)) return null
  return Math.round((listingPrice - psaConsignmentFee(listingPrice)) * 100) / 100
}

export function psaCardUrl(id: string): string {
  return `https://app.collectors.com/collection/${encodeURIComponent(id)}`
}

export function psaEbayUrl(ebayItemId: string): string {
  return `https://www.ebay.com/itm/${encodeURIComponent(ebayItemId)}`
}

export function isPsaEbayUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return (
      url.protocol === 'https:' &&
      (url.hostname === 'www.ebay.com' || url.hostname === 'ebay.com') &&
      url.pathname.startsWith('/itm/')
    )
  } catch {
    return false
  }
}

export function isPsaCardUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return (
      url.protocol === 'https:' &&
      (url.hostname === 'app.collectors.com' || url.hostname.endsWith('.collectors.com')) &&
      (url.pathname.startsWith('/collection/') || url.pathname.startsWith('/item/'))
    )
  } catch {
    return false
  }
}

function csvBlank(value: string | undefined): boolean {
  const trimmed = (value ?? '').trim()
  return !trimmed || trimmed === '-'
}

function csvMoney(value: string | undefined): number | null {
  if (csvBlank(value)) return null
  return money(value)
}

/** Parse MM/DD/YYYY (Collectors export) into a UTC calendar day index. */
export function parseCollectorsDate(value: string | undefined): number | null {
  if (csvBlank(value)) return null
  const match = String(value)
    .trim()
    .match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
  if (!match) return calendarDay(value)
  const month = Number(match[1])
  const day = Number(match[2])
  const year = Number(match[3])
  if (!(month >= 1 && month <= 12 && day >= 1 && day <= 31 && year >= 1970)) return null
  return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000)
}

function parseCsvLine(line: string): string[] {
  const cells: string[] = []
  let current = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"'
          i++
        } else inQuotes = false
      } else current += ch
      continue
    }
    if (ch === '"') {
      inQuotes = true
      continue
    }
    if (ch === ',') {
      cells.push(current)
      current = ''
      continue
    }
    current += ch
  }
  cells.push(current)
  return cells
}

/**
 * Collectors “Download CSV” export from /collection/api/download/export.
 * Vaulted cards: Active + Vaulted/Vault Bound. Listed = Fixed Price/Auction.
 * Pending sales: Sold Status “Processing Payout”.
 */
export function parsePsaCollectionCsv(csvText: string): {
  vaulted: PsaVaultItem[]
  listed: PsaVaultItem[]
  sold: PsaSoldItem[]
} {
  const lines = csvText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
  if (lines.length < 2) return { vaulted: [], listed: [], sold: [] }

  const headers = parseCsvLine(lines[0]!).map((header) => header.trim())
  const index = (name: string): number => headers.findIndex((header) => header === name)
  const itemIdx = index('Item')
  const certIdx = index('Cert Number')
  const vaultStatusIdx = index('Vault Status')
  const vaultedDateIdx = index('Vaulted Date')
  const listingStatusIdx = index('Listing Status')
  const listingPriceIdx = index('Listing Price')
  const itemStatusIdx = index('Item Status')
  const soldStatusIdx = index('Sold Status')
  const soldProceedsIdx = index('Sold Proceeds')
  if (itemIdx < 0 || certIdx < 0) return { vaulted: [], listed: [], sold: [] }

  const vaulted: PsaVaultItem[] = []
  const listed: PsaVaultItem[] = []
  const sold: PsaSoldItem[] = []
  const seenVault = new Set<string>()
  const seenSold = new Set<string>()

  for (const line of lines.slice(1)) {
    const cells = parseCsvLine(line)
    const at = (idx: number): string => (idx >= 0 ? (cells[idx] ?? '').trim() : '')
    const cert = at(certIdx)
    const name = at(itemIdx)
    if (!cert || !name) continue
    const id = cert
    const itemStatus = at(itemStatusIdx)
    const vaultStatus = at(vaultStatusIdx)
    const listingStatus = at(listingStatusIdx)
    const soldStatus = at(soldStatusIdx)
    const listingPrice = csvMoney(at(listingPriceIdx))
    const isVaulted =
      itemStatus === 'Active' && (vaultStatus === 'Vaulted' || vaultStatus === 'Vault Bound')
    const isListed = listingStatus === 'Fixed Price' || listingStatus === 'Auction'

    if (isVaulted && !seenVault.has(id)) {
      seenVault.add(id)
      const row: PsaVaultItem = {
        id,
        name,
        url: psaCardUrl(id),
        listingPrice: isListed ? listingPrice : null,
        likes: null,
        vaultedDay: parseCollectorsDate(at(vaultedDateIdx)),
        listed: isListed,
        ebayItemId: null,
        certNumber: cert || null
      }
      vaulted.push(row)
      if (isListed) listed.push({ ...row, listed: true })
    }

    if (!csvBlank(soldStatus) && soldStatus !== '-' && !seenSold.has(id)) {
      seenSold.add(id)
      sold.push({
        id,
        name,
        proceeds: csvMoney(at(soldProceedsIdx)),
        status: soldStatus,
        certNumber: cert || null,
        listingPrice
      })
    }
  }

  return { vaulted, listed, sold }
}

/** Cert number → vaulted calendar day from the Collectors CSV export. */
export function vaultedDaysByCertFromCsv(csvText: string): Record<string, number> {
  const lines = csvText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
  if (lines.length < 2) return {}

  const headers = parseCsvLine(lines[0]!).map((header) => header.trim())
  const certIdx = headers.findIndex((header) => header === 'Cert Number')
  const vaultedDateIdx = headers.findIndex((header) => header === 'Vaulted Date')
  if (certIdx < 0 || vaultedDateIdx < 0) return {}

  const out: Record<string, number> = {}
  for (const line of lines.slice(1)) {
    const cells = parseCsvLine(line)
    const cert = (cells[certIdx] ?? '').trim()
    if (!cert) continue
    const day = parseCollectorsDate((cells[vaultedDateIdx] ?? '').trim())
    if (day !== null) out[cert] = day
  }
  return out
}

export function calendarDay(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'number' && Number.isFinite(value)) {
    const ms = value > 1e12 ? value : value > 1e9 ? value * 1000 : Number.NaN
    if (!Number.isFinite(ms)) return null
    return Math.floor(ms / 86_400_000)
  }
  const parsed = Date.parse(String(value))
  if (!Number.isFinite(parsed)) return null
  return Math.floor(parsed / 86_400_000)
}

export function daysBetween(fromDay: number | null, toDay: number): number | null {
  if (fromDay === null) return null
  return Math.max(0, toDay - fromDay)
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : typeof value === 'number' && Number.isFinite(value) ? String(value) : ''
}

function money(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.round(value * 100) / 100
  if (typeof value === 'string' && value.trim()) {
    const normalized = value.replace(/\$/g, '').replace(/,/g, '').trim()
    const parsed = Number(normalized)
    if (Number.isFinite(parsed)) return Math.round(parsed * 100) / 100
  }
  return null
}

function whole(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return Math.round(value)
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value)
    if (Number.isFinite(parsed) && parsed >= 0) return Math.round(parsed)
  }
  return null
}

function idOf(record: Record<string, unknown>): string {
  for (const key of ['id', 'itemId', 'vaultItemId', 'collectorsItemId', 'certificationId', 'certNumber', 'cert']) {
    const value = text(record[key])
    if (value) return value
  }
  return ''
}

function nameOf(record: Record<string, unknown>): string {
  for (const key of ['name', 'title', 'displayName', 'itemName', 'description', 'cardName', 'variantTitle']) {
    const value = text(record[key])
    if (value) return value
  }
  return ''
}

function listingPriceOf(record: Record<string, unknown>): number | null {
  for (const key of [
    'listingPrice',
    'listPrice',
    'askingPrice',
    'price',
    'buyItNowPrice',
    'currentPrice',
    'salePrice',
    'amount'
  ]) {
    const value = money(record[key])
    if (value !== null) return value
  }
  const listing = record.listing
  if (listing && typeof listing === 'object') return listingPriceOf(listing as Record<string, unknown>)
  return null
}

function likesOf(record: Record<string, unknown>): number | null {
  for (const key of ['likes', 'likeCount', 'favorites', 'watchCount', 'watchers', 'favoriteCount']) {
    const value = whole(record[key])
    if (value !== null) return value
  }
  return null
}

function vaultedDayOf(record: Record<string, unknown>): number | null {
  for (const key of ['vaultedDate', 'vaultedAt', 'vaultDate', 'dateVaulted', 'createdAt', 'createdOn', 'intakeDate']) {
    const value = calendarDay(record[key] as string | number | null | undefined)
    if (value !== null) return value
  }
  return null
}

function statusOf(record: Record<string, unknown>): string {
  for (const key of ['status', 'saleStatus', 'payoutStatus', 'state', 'paymentStatus']) {
    const value = text(record[key])
    if (value) return value
  }
  return ''
}

function proceedsOf(record: Record<string, unknown>): number | null {
  for (const key of ['proceeds', 'payout', 'netPayout', 'sellerPayout', 'salePrice', 'amount', 'total']) {
    const value = money(record[key])
    if (value !== null) return value
  }
  return null
}

function urlOf(record: Record<string, unknown>, id: string): string {
  for (const key of ['url', 'href', 'itemUrl', 'permalink']) {
    const value = text(record[key])
    if (value.startsWith('https://')) return value
  }
  return id ? psaCardUrl(id) : ''
}

function looksLikeItem(record: Record<string, unknown>): boolean {
  return Boolean(idOf(record) && nameOf(record))
}

function walkArrays(node: unknown, visit: (items: unknown[]) => void, depth = 0): void {
  if (depth > 8 || node === null || node === undefined) return
  if (Array.isArray(node)) {
    visit(node)
    for (const item of node) walkArrays(item, visit, depth + 1)
    return
  }
  if (typeof node === 'object') {
    for (const value of Object.values(node as Record<string, unknown>)) walkArrays(value, visit, depth + 1)
  }
}

export function extractObjectArrays(payload: unknown): Record<string, unknown>[][] {
  const arrays: Record<string, unknown>[][] = []
  walkArrays(payload, (items) => {
    const records = items.filter(
      (item): item is Record<string, unknown> => typeof item === 'object' && item !== null && !Array.isArray(item)
    )
    if (records.length > 0 && records.some(looksLikeItem)) arrays.push(records)
  })
  return arrays
}

export function parsePsaVaultItems(payload: unknown, listed: boolean): PsaVaultItem[] {
  const items: PsaVaultItem[] = []
  const seen = new Set<string>()
  for (const records of extractObjectArrays(payload)) {
    for (const record of records) {
      const id = idOf(record)
      const name = nameOf(record)
      if (!id || !name || seen.has(id)) continue
      seen.add(id)
      items.push({
        id,
        name,
        url: urlOf(record, id),
        listingPrice: listed ? listingPriceOf(record) : listingPriceOf(record),
        likes: likesOf(record),
        vaultedDay: vaultedDayOf(record),
        listed
      })
    }
  }
  return items
}

export function parsePsaSoldItems(payload: unknown): PsaSoldItem[] {
  const items: PsaSoldItem[] = []
  const seen = new Set<string>()
  for (const records of extractObjectArrays(payload)) {
    for (const record of records) {
      const id = idOf(record)
      const name = nameOf(record)
      if (!id || !name || seen.has(id)) continue
      seen.add(id)
      const cert =
        text(record.certNumber) || text(record.cert) || text(record.certificationId) || null
      items.push({
        id,
        name,
        proceeds: proceedsOf(record),
        status: statusOf(record),
        certNumber: cert,
        listingPrice: listingPriceOf(record)
      })
    }
  }
  return items
}

export function isProcessingPayout(status: string): boolean {
  const normalized = status.trim().toLowerCase()
  if (!normalized) return false
  if (normalized.includes('processing payout')) return true
  if (normalized.includes('processing') && normalized.includes('payout')) return true
  return normalized === 'processing_payout' || normalized === 'processingpayout'
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100
}

export function buildPsaSellingBoard(
  vaulted: readonly PsaVaultItem[],
  listed: readonly PsaVaultItem[],
  sold: readonly PsaSoldItem[],
  notes: Record<string, PsaPurchaseNote>,
  now = Date.now(),
  likesUpdatedAt: number | null = null,
  inbound: readonly PsaVaultItem[] = []
): PsaSellingSnapshot {
  const today = Math.floor(now / 86_400_000)
  const byId = new Map<string, PsaVaultItem>()
  for (const item of vaulted) {
    byId.set(item.id, {
      ...item,
      listed: false,
      ebayItemId: item.ebayItemId ?? null,
      certNumber: item.certNumber ?? null
    })
  }
  for (const item of listed) {
    const existing = byId.get(item.id)
    if (existing) {
      byId.set(item.id, {
        ...existing,
        listed: true,
        listingPrice: item.listingPrice ?? existing.listingPrice,
        likes: item.likes ?? existing.likes,
        vaultedDay: existing.vaultedDay ?? item.vaultedDay,
        url: item.url || existing.url,
        ebayItemId: item.ebayItemId ?? existing.ebayItemId ?? null,
        certNumber: existing.certNumber ?? item.certNumber ?? null,
        likesUpdatedAt: item.likesUpdatedAt ?? existing.likesUpdatedAt ?? null,
        greenValue: existing.greenValue ?? item.greenValue ?? null,
        partnerOffer: existing.partnerOffer ?? item.partnerOffer ?? null,
        costBasis: existing.costBasis ?? item.costBasis ?? null,
        gradeValue: existing.gradeValue ?? item.gradeValue ?? null,
        gradingCompany: existing.gradingCompany ?? item.gradingCompany ?? null,
        certIssuer: existing.certIssuer ?? item.certIssuer ?? null,
        listedAt: item.listedAt ?? existing.listedAt ?? null,
        views24h: existing.views24h ?? item.views24h ?? null,
        totalWatchers: existing.totalWatchers ?? item.totalWatchers ?? null,
        watchers1d: existing.watchers1d ?? item.watchers1d ?? null,
        watchers7d: existing.watchers7d ?? item.watchers7d ?? null
      })
    } else {
      byId.set(item.id, {
        ...item,
        listed: true,
        ebayItemId: item.ebayItemId ?? null,
        certNumber: item.certNumber ?? null,
        likesUpdatedAt: item.likesUpdatedAt ?? null
      })
    }
  }

  const cards = [...byId.values()]
  // Prefer vaulted over inbound when the same id appears in both (status transition).
  const inboundOnly = inbound.filter((item) => item.id && !byId.has(item.id))
  if (
    cards.length === 0 &&
    inboundOnly.length === 0 &&
    sold.every((item) => !isProcessingPayout(item.status))
  ) {
    return { status: 'empty', message: 'No cards in your PSA vault.' }
  }

  let reportedCost = 0
  const rows: PsaVaultedCard[] = cards.map((card) => {
    const purchasePrice = purchasePriceFor(card.id, card.costBasis, notes)
    if (purchasePrice !== null) reportedCost += purchasePrice
    const listingPrice = card.listed ? card.listingPrice : null
    const projectedPayout = psaProjectedPayout(listingPrice)
    const margin =
      purchasePrice !== null && projectedPayout !== null ? roundMoney(projectedPayout - purchasePrice) : null
    return {
      id: card.id,
      name: card.name,
      url: psaCardUrl(card.id),
      purchasePrice,
      greenValue: typeof card.greenValue === 'number' && Number.isFinite(card.greenValue) ? card.greenValue : null,
      listingPrice,
      projectedPayout,
      margin,
      views24h: finiteCount(card.listed ? card.views24h : null),
      totalWatchers: finiteCount(card.listed ? card.totalWatchers : null),
      watchers1d: finiteCount(card.listed ? card.watchers1d : null),
      watchers7d: finiteCount(card.listed ? card.watchers7d : null),
      partnerOffer:
        typeof card.partnerOffer === 'number' && Number.isFinite(card.partnerOffer) ? card.partnerOffer : null,
      // Likes are the listing's watcher count, now read from Comps API.
      likes: card.listed ? finiteCount(card.totalWatchers) : null,
      vaultedDay: card.vaultedDay,
      daysVaulted: daysBetween(card.vaultedDay, today),
      daysListed:
        card.listed && typeof card.listedAt === 'number' && Number.isFinite(card.listedAt)
          ? daysBetween(Math.floor(card.listedAt / 86_400_000), today)
          : null,
      listed: card.listed,
      ebayItemId: card.listed ? card.ebayItemId ?? null : null,
      certNumber: card.certNumber?.trim() ? card.certNumber.trim() : null,
      grader: psaCardLadderGrader(card),
      likesUpdatedAt: card.listed && card.likesUpdatedAt && card.likesUpdatedAt > 0 ? card.likesUpdatedAt : null,
      listedAt: card.listed && typeof card.listedAt === 'number' && Number.isFinite(card.listedAt) ? card.listedAt : null
    }
  })

  rows.sort((a, b) => {
    if (a.listed !== b.listed) return a.listed ? -1 : 1
    if (a.listed && b.listed) {
      const aListing = a.listingPrice
      const bListing = b.listingPrice
      if (aListing === null && bListing === null) return a.name.localeCompare(b.name)
      if (aListing === null) return 1
      if (bListing === null) return -1
      if (aListing !== bListing) return bListing - aListing
      return a.name.localeCompare(b.name)
    }
    const aPrice = a.purchasePrice
    const bPrice = b.purchasePrice
    if (aPrice === null && bPrice === null) return a.name.localeCompare(b.name)
    if (aPrice === null) return 1
    if (bPrice === null) return -1
    if (aPrice !== bPrice) return bPrice - aPrice
    return a.name.localeCompare(b.name)
  })

  const inboundRows: PsaInboundCard[] = inboundOnly.map((card) => {
    const purchasePrice = purchasePriceFor(card.id, card.costBasis, notes)
    if (purchasePrice !== null) reportedCost += purchasePrice
    return {
      id: card.id,
      name: card.name,
      url: psaCardUrl(card.id),
      purchasePrice,
      certNumber: card.certNumber?.trim() ? card.certNumber.trim() : null,
      grader: psaCardLadderGrader(card)
    }
  })
  inboundRows.sort((a, b) => {
    const aPrice = a.purchasePrice
    const bPrice = b.purchasePrice
    if (aPrice === null && bPrice === null) return a.name.localeCompare(b.name)
    if (aPrice === null) return 1
    if (bPrice === null) return -1
    if (aPrice !== bPrice) return bPrice - aPrice
    return a.name.localeCompare(b.name)
  })

  const pendingSource = sold.filter((item) => isProcessingPayout(item.status))
  const pendingRows: PsaPendingSale[] = pendingSource.map((item) => {
    const purchasePrice = purchasePriceFor(item.id, item.costBasis, notes)
    const payout = item.proceeds
    const listingPrice =
      typeof item.listingPrice === 'number' && Number.isFinite(item.listingPrice) ? item.listingPrice : null
    const margin =
      purchasePrice !== null && payout !== null ? roundMoney(payout - purchasePrice) : null
    return {
      id: item.id,
      name: item.name,
      url: psaCardUrl(item.id),
      purchasePrice,
      listingPrice,
      payout,
      margin,
      certNumber: item.certNumber?.trim() ? item.certNumber.trim() : null,
      grader: psaCardLadderGrader(item)
    }
  })
  pendingRows.sort((a, b) => {
    const aPayout = a.payout
    const bPayout = b.payout
    if (aPayout === null && bPayout === null) return a.name.localeCompare(b.name)
    if (aPayout === null) return 1
    if (bPayout === null) return -1
    if (aPayout !== bPayout) return bPayout - aPayout
    return a.name.localeCompare(b.name)
  })

  const pendingSalesTotal = roundMoney(
    pendingRows.reduce((sum, item) => sum + (item.payout ?? 0), 0)
  )

  return {
    status: 'ready',
    reportedCost: roundMoney(reportedCost),
    cardCount: rows.length,
    pendingSalesTotal,
    likesUpdatedAt,
    compsRequestsThisMonth: 0,
    compsUpdatedAt: null,
    compsApiKeySaved: false,
    compsError: null,
    vaulted: rows.map((row) => {
      const source = cards.find((card) => card.id === row.id)
      return source ? { ...row, name: psaTitleWithGrade(row.name, source) } : row
    }),
    inbound: inboundRows.map((row) => {
      const source = inboundOnly.find((card) => card.id === row.id)
      return source ? { ...row, name: psaTitleWithGrade(row.name, source) } : row
    }),
    pending: pendingRows.map((row) => {
      const source = pendingSource.find((item) => item.id === row.id)
      return source ? { ...row, name: psaTitleWithGrade(row.name, source) } : row
    })
  }
}

function finiteCount(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.round(value) : null
}

const GRADING_COMPANIES: Record<number, string> = {
  1: 'PSA',
  3: 'BGS',
  6: 'CGC'
}

export type PsaVaultedSort = 'listing-price' | 'time-listed' | 'watchers' | 'views'

function descendingNullable(left: number | null | undefined, right: number | null | undefined): number {
  const a = typeof left === 'number' && Number.isFinite(left) ? left : null
  const b = typeof right === 'number' && Number.isFinite(right) ? right : null
  if (a === null && b === null) return 0
  if (a === null) return 1
  if (b === null) return -1
  return b - a
}

/** Sort vaulted cards with listed cards first, then by the selected option. */
export function sortPsaVaultedCards(items: readonly PsaVaultedCard[], sort: PsaVaultedSort): PsaVaultedCard[] {
  return [...items].sort((a, b) => {
    if (a.listed !== b.listed) return a.listed ? -1 : 1
    let compared = 0
    if (sort === 'listing-price') compared = descendingNullable(a.listingPrice, b.listingPrice)
    else if (sort === 'time-listed') compared = descendingNullable(a.listedAt, b.listedAt)
    else if (sort === 'watchers') compared = descendingNullable(a.totalWatchers, b.totalWatchers)
    else compared = descendingNullable(a.views24h, b.views24h)

    if (compared !== 0) return compared
    if (!a.listed && !b.listed) {
      const purchase = descendingNullable(a.purchasePrice, b.purchasePrice)
      if (purchase !== 0) return purchase
    } else if (sort !== 'listing-price') {
      const listing = descendingNullable(a.listingPrice, b.listingPrice)
      if (listing !== 0) return listing
    }
    return a.name.localeCompare(b.name)
  })
}

export function psaCardLadderGrader(item: {
  gradingCompany?: string | null
  certIssuer?: number | null
}): string | null {
  const company =
    item.gradingCompany?.trim() ||
    (item.certIssuer != null ? GRADING_COMPANIES[item.certIssuer] ?? '' : '')
  return cardLadderGrader(company)
}

/** Prefix an item title with its grading company and grade, such as "PSA 10" or "BGS 8.5". */
export function psaTitleWithGrade(
  name: string,
  item: { gradingCompany?: string | null; gradeValue?: string | null; certIssuer?: number | null }
): string {
  const company =
    item.gradingCompany?.trim() ||
    (item.certIssuer != null ? GRADING_COMPANIES[item.certIssuer] ?? '' : '')
  const grade = item.gradeValue?.trim() ?? ''
  const prefix = [company, grade].filter(Boolean).join(' ')
  if (!prefix) return name
  if (name === prefix || name.startsWith(`${prefix} `)) return name
  return `${prefix} ${name}`.trim()
}

/** Use a saved purchase price when the user entered or cleared one. Otherwise use the cost PSA attached. */
export function purchasePriceFor(
  id: string,
  costBasis: number | null | undefined,
  notes: Record<string, PsaPurchaseNote>
): number | null {
  if (Object.prototype.hasOwnProperty.call(notes, id)) {
    const note = notes[id]
    if (note?.cleared) return null
    if (note?.purchasePrice != null) return note.purchasePrice
  }
  return parsePurchasePrice(costBasis)
}

export function parsePurchasePrice(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return Math.round(value * 100) / 100
  if (typeof value === 'string') {
    const normalized = value.trim().replace(/\$/g, '').replace(/,/g, '')
    if (!normalized) return null
    const parsed = Number(normalized)
    if (Number.isFinite(parsed) && parsed > 0) return Math.round(parsed * 100) / 100
  }
  return null
}
