import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { emptyInventoryEntry, type InventoryCache, type InventoryEntry } from '../shared/inventory'

type Persisted = {
  psaVault?: unknown
  fanaticsVault?: unknown
  fanaticsCash?: unknown
  altVault?: unknown
  physical?: unknown
}

function filePath(): string {
  return path.join(app.getPath('userData'), 'inventory.json')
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

function parseEntry(raw: unknown): InventoryEntry {
  if (typeof raw !== 'object' || raw === null) return emptyInventoryEntry()
  const record = raw as { value?: unknown; updatedAt?: unknown }
  const value =
    typeof record.value === 'number' && Number.isFinite(record.value) ? Math.round(record.value * 100) / 100 : null
  const updatedAt =
    typeof record.updatedAt === 'number' && Number.isFinite(record.updatedAt) ? Math.max(0, Math.floor(record.updatedAt)) : 0
  return { value, updatedAt }
}

export function readInventoryCache(): InventoryCache {
  const data = readPersisted()
  return {
    psaVault: parseEntry(data.psaVault),
    fanaticsVault: parseEntry(data.fanaticsVault),
    fanaticsCash: parseEntry(data.fanaticsCash),
    altVault: parseEntry(data.altVault),
    physical: parseEntry(data.physical)
  }
}

export function writeInventoryCache(cache: InventoryCache): void {
  writePersisted(cache)
}

export function saveInventoryEntry(
  key: keyof InventoryCache,
  value: number | null,
  updatedAt = Date.now()
): InventoryCache {
  const cache = readInventoryCache()
  cache[key] = { value, updatedAt }
  writeInventoryCache(cache)
  return cache
}

export function saveInventoryEntries(
  entries: Partial<Record<keyof InventoryCache, number | null>>,
  updatedAt = Date.now()
): InventoryCache {
  const cache = readInventoryCache()
  for (const [key, value] of Object.entries(entries) as Array<[keyof InventoryCache, number | null]>) {
    if (value === undefined) continue
    cache[key] = { value, updatedAt }
  }
  writeInventoryCache(cache)
  return cache
}
