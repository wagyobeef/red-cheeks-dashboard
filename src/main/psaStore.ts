import { app, safeStorage } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { parsePurchasePrice, type PsaPurchaseNote } from '../shared/psaSelling'
import { UserFacingError } from './errors'

export type PsaLikeCacheEntry = {
  likes: number | null
  ebayItemId: string | null
  updatedAt: number
}

/** Bump when likes scrape semantics change and cached counts should be re-fetched. */
export const PSA_LIKES_PARSER_VERSION = 2

type Persisted = {
  accessTokenEncrypted?: string
  refreshTokenEncrypted?: string
  notes?: Record<string, { purchasePrice?: unknown; cleared?: unknown }>
  likes?: Record<string, { likes?: unknown; ebayItemId?: unknown; updatedAt?: unknown }>
  likesParserVersion?: number
  vaultedDays?: Record<string, unknown>
}

function filePath(): string {
  return path.join(app.getPath('userData'), 'psa.json')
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

export function readPsaNotes(): Record<string, PsaPurchaseNote> {
  const notes = readPersisted().notes ?? {}
  const parsed: Record<string, PsaPurchaseNote> = {}
  for (const [id, note] of Object.entries(notes)) {
    if (!id || typeof note !== 'object' || note === null) continue
    const purchasePrice = parsePurchasePrice(note.purchasePrice)
    parsed[id] = note.cleared === true && purchasePrice === null
      ? { purchasePrice: null, cleared: true }
      : { purchasePrice }
  }
  return parsed
}

export function savePsaNote(id: string, note: PsaPurchaseNote): void {
  const data = readPersisted()
  const notes = { ...data.notes }
  if (note.purchasePrice === null) notes[id] = { purchasePrice: null, cleared: true }
  else notes[id] = { purchasePrice: note.purchasePrice }
  data.notes = notes
  writePersisted(data)
}

export function readStoredPsaTokens(): { accessToken: string; refreshToken: string | null } | null {
  const accessToken = decrypt(readPersisted().accessTokenEncrypted)
  if (!accessToken) return null
  return { accessToken, refreshToken: decrypt(readPersisted().refreshTokenEncrypted) }
}

export function saveStoredPsaTokens(accessToken: string, refreshToken: string | null): void {
  const data = readPersisted()
  data.accessTokenEncrypted = encrypt(accessToken)
  if (refreshToken) data.refreshTokenEncrypted = encrypt(refreshToken)
  else delete data.refreshTokenEncrypted
  writePersisted(data)
}

export function clearStoredPsaTokens(): void {
  const data = readPersisted()
  delete data.accessTokenEncrypted
  delete data.refreshTokenEncrypted
  writePersisted(data)
}

export function readPsaLikes(): Record<string, PsaLikeCacheEntry> {
  const data = readPersisted()
  // v2: stop trusting unscoped watchCount matches (related-item "23" false positives).
  if ((data.likesParserVersion ?? 0) < PSA_LIKES_PARSER_VERSION) {
    const likes = { ...(data.likes ?? {}) }
    for (const [id, entry] of Object.entries(likes)) {
      if (!id || typeof entry !== 'object' || entry === null) continue
      likes[id] = {
        ...entry,
        likes: null,
        updatedAt: 0
      }
    }
    data.likes = likes
    data.likesParserVersion = PSA_LIKES_PARSER_VERSION
    writePersisted(data)
  }

  const likes = data.likes ?? {}
  const parsed: Record<string, PsaLikeCacheEntry> = {}
  for (const [id, entry] of Object.entries(likes)) {
    if (!id || typeof entry !== 'object' || entry === null) continue
    const value = typeof entry.likes === 'number' && Number.isFinite(entry.likes) ? Math.max(0, Math.round(entry.likes)) : null
    const ebayItemId = typeof entry.ebayItemId === 'string' && entry.ebayItemId.trim() ? entry.ebayItemId.trim() : null
    const updatedAt = typeof entry.updatedAt === 'number' && Number.isFinite(entry.updatedAt) ? entry.updatedAt : 0
    parsed[id] = { likes: value, ebayItemId, updatedAt }
  }
  return parsed
}

export function savePsaLike(
  id: string,
  entry: {
    likes: number | null
    ebayItemId: string | null
    updatedAt?: number
    /** When true and likes is null, keep the previous count (failed scrape). Never across ebayItemId changes. */
    preserveOnNull?: boolean
  }
): void {
  if (!id) return
  const data = readPersisted()
  const likes = { ...data.likes }
  const previous = likes[id]
  const previousLikes =
    previous && typeof previous === 'object' && typeof previous.likes === 'number' && Number.isFinite(previous.likes)
      ? Math.max(0, Math.round(previous.likes))
      : null
  const previousEbay =
    previous && typeof previous === 'object' && typeof previous.ebayItemId === 'string' && previous.ebayItemId.trim()
      ? previous.ebayItemId.trim()
      : null
  const nextEbay = entry.ebayItemId ?? previousEbay
  const relisted = Boolean(nextEbay && previousEbay && nextEbay !== previousEbay)
  const preserve = Boolean(entry.preserveOnNull) && !relisted && previousEbay === nextEbay
  // Trust explicit counts. Only keep the prior value when a scrape misses on the same listing.
  likes[id] = {
    likes: entry.likes !== null ? entry.likes : preserve ? previousLikes : null,
    ebayItemId: nextEbay,
    updatedAt: entry.updatedAt ?? Date.now()
  }
  data.likes = likes
  writePersisted(data)
}

export function readPsaVaultedDays(): Record<string, number> {
  const raw = readPersisted().vaultedDays ?? {}
  const parsed: Record<string, number> = {}
  for (const [id, value] of Object.entries(raw)) {
    if (!id || typeof value !== 'number' || !Number.isFinite(value)) continue
    parsed[id] = Math.floor(value)
  }
  return parsed
}

export function savePsaVaultedDays(days: Record<string, number | null | undefined>): void {
  const data = readPersisted()
  const next = { ...readPsaVaultedDays() }
  for (const [id, value] of Object.entries(days)) {
    if (!id || value == null || !Number.isFinite(value)) continue
    next[id] = Math.floor(value)
  }
  data.vaultedDays = next
  writePersisted(data)
}
