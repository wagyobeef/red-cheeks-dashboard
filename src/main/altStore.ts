import { app, safeStorage } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import type { AltNote, AltPlacement } from '../shared/alt'
import { WATCHING_SAMPLE_LIMIT } from '../shared/alt'
import { UserFacingError } from './errors'

export type AltBuyNowLotCache = {
  certNumber: string
  grader: string | null
  assetId: string | null
  gradeKey: string | null
  lowestBuyNow: number | null
  checkedAt: number
}

export type AltBuyNowCardCache = {
  lowestBuyNow: number | null
  checkedAt: number
}

type Persisted = {
  sessionTokenEncrypted?: string
  notes?: Record<string, { marketPrice?: unknown; placement?: unknown }>
  watchingSample?: unknown
  buyNowLots?: unknown
  buyNowCards?: unknown
  buyNowVersion?: unknown
}

export const ALT_BUY_NOW_CACHE_VERSION = 2

export function altBuyNowCacheCurrent(): boolean {
  return readPersisted().buyNowVersion === ALT_BUY_NOW_CACHE_VERSION
}

function filePath(): string {
  return path.join(app.getPath('userData'), 'alt.json')
}

function readPersisted(): Persisted {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath(), 'utf8')) as unknown
    if (typeof parsed !== 'object' || parsed === null) return {}
    return parsed as Persisted
  } catch {
    return {}
  }
}

function writePersisted(data: Persisted): void {
  const target = filePath()
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, JSON.stringify(data), { encoding: 'utf8', mode: 0o600 })
  fs.chmodSync(target, 0o600)
}

function encrypt(value: string): string {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new UserFacingError('This computer cannot encrypt saved credentials.')
  }
  return safeStorage.encryptString(value).toString('base64')
}

function decrypt(value: string | undefined): string | null {
  if (!value) return null
  try {
    return safeStorage.decryptString(Buffer.from(value, 'base64'))
  } catch {
    return null
  }
}

function placement(value: unknown): AltPlacement {
  return value === 'pinned' || value === 'hidden' ? value : 'auto'
}

function marketPrice(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null
  return Math.round(value * 100) / 100
}

export function readAltNotes(): Record<string, AltNote> {
  const notes = readPersisted().notes ?? {}
  const parsed: Record<string, AltNote> = {}
  for (const [id, note] of Object.entries(notes)) {
    if (!id || typeof note !== 'object' || note === null) continue
    parsed[id] = { marketPrice: marketPrice(note.marketPrice), placement: placement(note.placement) }
  }
  return parsed
}

export function saveAltNote(id: string, note: AltNote): void {
  const data = readPersisted()
  const notes = { ...data.notes }
  if (note.marketPrice === null && note.placement === 'auto') delete notes[id]
  else notes[id] = { marketPrice: note.marketPrice, placement: note.placement }
  data.notes = notes
  writePersisted(data)
}

export function readWatchingSample(): string[] {
  const sample = readPersisted().watchingSample
  if (!Array.isArray(sample)) return []
  const ids: string[] = []
  for (const id of sample) {
    if (typeof id !== 'string' || !id || ids.includes(id)) continue
    ids.push(id)
    if (ids.length >= WATCHING_SAMPLE_LIMIT) break
  }
  return ids
}

export function saveWatchingSample(ids: readonly string[]): void {
  const data = readPersisted()
  data.watchingSample = ids.slice(0, WATCHING_SAMPLE_LIMIT)
  writePersisted(data)
}

export function readStoredAltSession(): string | null {
  return decrypt(readPersisted().sessionTokenEncrypted)
}

export function saveStoredAltSession(token: string): void {
  const data = readPersisted()
  data.sessionTokenEncrypted = encrypt(token)
  writePersisted(data)
}

export function clearStoredAltSession(): void {
  const data = readPersisted()
  delete data.sessionTokenEncrypted
  writePersisted(data)
}

function buyNowPrice(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null
  return Math.round(value * 100) / 100
}

function checkedAt(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

export function readAltBuyNowLots(): Record<string, AltBuyNowLotCache> {
  const raw = readPersisted().buyNowLots
  if (typeof raw !== 'object' || raw === null) return {}
  const lots: Record<string, AltBuyNowLotCache> = {}
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!id || typeof value !== 'object' || value === null) continue
    const record = value as Record<string, unknown>
    const certNumber = typeof record.certNumber === 'string' ? record.certNumber.trim() : ''
    const checked = checkedAt(record.checkedAt)
    if (!certNumber || checked === null) continue
    lots[id] = {
      certNumber,
      grader: typeof record.grader === 'string' && record.grader.trim() ? record.grader.trim() : null,
      assetId: typeof record.assetId === 'string' && record.assetId ? record.assetId : null,
      gradeKey: typeof record.gradeKey === 'string' && record.gradeKey ? record.gradeKey : null,
      lowestBuyNow: buyNowPrice(record.lowestBuyNow),
      checkedAt: checked
    }
  }
  return lots
}

export function readAltBuyNowCards(): Record<string, AltBuyNowCardCache> {
  const raw = readPersisted().buyNowCards
  if (typeof raw !== 'object' || raw === null) return {}
  const cards: Record<string, AltBuyNowCardCache> = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!key || typeof value !== 'object' || value === null) continue
    const record = value as Record<string, unknown>
    const checked = checkedAt(record.checkedAt)
    if (checked === null) continue
    cards[key] = { lowestBuyNow: buyNowPrice(record.lowestBuyNow), checkedAt: checked }
  }
  return cards
}

export function saveAltBuyNowCache(lots: Record<string, AltBuyNowLotCache>, cards: Record<string, AltBuyNowCardCache>): void {
  const data = readPersisted()
  data.buyNowLots = lots
  data.buyNowCards = cards
  writePersisted(data)
}

export function markAltBuyNowCacheCurrent(): void {
  const data = readPersisted()
  data.buyNowVersion = ALT_BUY_NOW_CACHE_VERSION
  writePersisted(data)
}

export function altBuyNowPrices(lots: Record<string, AltBuyNowLotCache> = readAltBuyNowLots()): Record<string, number | null> {
  if (!altBuyNowCacheCurrent()) return {}
  const prices: Record<string, number | null> = {}
  for (const [id, lot] of Object.entries(lots)) prices[id] = lot.lowestBuyNow
  return prices
}
