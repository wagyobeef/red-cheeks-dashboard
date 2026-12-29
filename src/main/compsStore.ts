import { app, safeStorage } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { utcMonthKey, type CompsListingMetrics } from '../shared/compsApi'
import { UserFacingError } from './errors'

export type CompsCacheEntry = CompsListingMetrics & {
  updatedAt: number
}

type Persisted = {
  apiKeyEncrypted?: string
  listings?: Record<string, Partial<CompsCacheEntry>>
  refreshedAt?: number
  quotaUsed?: number
  quotaMonth?: string
  localUsageMonth?: string
  localUsageCount?: number
}

function filePath(): string {
  return path.join(app.getPath('userData'), 'comps.json')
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

function metric(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.round(value) : null
}

export function hasCompsApiKey(): boolean {
  return Boolean(readPersisted().apiKeyEncrypted)
}

export function readCompsApiKey(): string | null {
  return decrypt(readPersisted().apiKeyEncrypted)
}

export function saveCompsApiKey(apiKey: string): void {
  const value = apiKey.trim()
  const data = readPersisted()
  if (!value) {
    if (data.apiKeyEncrypted) return
    throw new UserFacingError('Enter a Comps API key.')
  }
  data.apiKeyEncrypted = encrypt(value)
  delete data.quotaUsed
  writePersisted(data)
}

export function clearCompsApiKey(): void {
  const data = readPersisted()
  delete data.apiKeyEncrypted
  delete data.quotaUsed
  writePersisted(data)
}

export function readCompsListings(): Record<string, CompsCacheEntry> {
  const listings = readPersisted().listings ?? {}
  const parsed: Record<string, CompsCacheEntry> = {}
  for (const [id, entry] of Object.entries(listings)) {
    if (!id || !entry || typeof entry !== 'object') continue
    const updatedAt = typeof entry.updatedAt === 'number' && Number.isFinite(entry.updatedAt) ? entry.updatedAt : 0
    parsed[id] = {
      views24h: metric(entry.views24h),
      totalWatchers: metric(entry.totalWatchers),
      watchers1d: metric(entry.watchers1d),
      watchers7d: metric(entry.watchers7d),
      updatedAt
    }
  }
  return parsed
}

export function saveCompsListings(entries: Record<string, CompsCacheEntry>, refreshedAt: number): void {
  const data = readPersisted()
  data.listings = { ...readCompsListings(), ...entries }
  data.refreshedAt = refreshedAt
  writePersisted(data)
}

export function readCompsRefreshedAt(): number | null {
  const value = readPersisted().refreshedAt
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

export function recordCompsUsage(counted: number, quotaUsed: number | null, now = Date.now()): void {
  const data = readPersisted()
  const month = utcMonthKey(now)
  if (data.localUsageMonth !== month) {
    data.localUsageMonth = month
    data.localUsageCount = 0
  }
  data.localUsageCount = (data.localUsageCount ?? 0) + Math.max(0, counted)
  if (quotaUsed !== null) {
    data.quotaUsed = quotaUsed
    data.quotaMonth = month
  }
  writePersisted(data)
}

export function readCompsRequestsThisMonth(now = Date.now()): number {
  const data = readPersisted()
  if (
    data.quotaMonth === utcMonthKey(now) &&
    typeof data.quotaUsed === 'number' &&
    Number.isFinite(data.quotaUsed) &&
    data.quotaUsed >= 0
  ) {
    return Math.round(data.quotaUsed)
  }
  if (data.localUsageMonth !== utcMonthKey(now)) return 0
  return typeof data.localUsageCount === 'number' && Number.isFinite(data.localUsageCount)
    ? Math.max(0, Math.round(data.localUsageCount))
    : 0
}
