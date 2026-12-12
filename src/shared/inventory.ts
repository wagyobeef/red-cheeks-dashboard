import type { AltSellingSnapshot } from './altSelling'
import type { SellingSnapshot } from './fanaticsSelling'
import type { PsaSellingSnapshot } from './psaSelling'

export const INVENTORY_STALE_MS = 12 * 60 * 60 * 1000

export type InventoryEntry = {
  value: number | null
  updatedAt: number
}

export type InventoryCache = {
  psaVault: InventoryEntry
  fanaticsVault: InventoryEntry
  fanaticsCash: InventoryEntry
  altVault: InventoryEntry
  physical: InventoryEntry
}

export type InventoryOverview = {
  total: number | null
  psaVault: number | null
  fanaticsVault: number | null
  fanaticsCash: number | null
  altVault: number | null
  physical: number | null
  updatedAt: {
    psaVault: number
    fanaticsVault: number
    fanaticsCash: number
    altVault: number
    physical: number
  }
}

export function emptyInventoryEntry(): InventoryEntry {
  return { value: null, updatedAt: 0 }
}

export function emptyInventoryCache(): InventoryCache {
  return {
    psaVault: emptyInventoryEntry(),
    fanaticsVault: emptyInventoryEntry(),
    fanaticsCash: emptyInventoryEntry(),
    altVault: emptyInventoryEntry(),
    physical: emptyInventoryEntry()
  }
}

export function isInventoryStale(updatedAt: number, now = Date.now()): boolean {
  if (!Number.isFinite(updatedAt) || updatedAt <= 0) return true
  return now - updatedAt >= INVENTORY_STALE_MS
}

export function inventoryTotal(parts: ReadonlyArray<number | null | undefined>): number | null {
  let sum = 0
  let count = 0
  for (const part of parts) {
    if (typeof part !== 'number' || !Number.isFinite(part)) continue
    sum += part
    count += 1
  }
  if (count === 0) return null
  return Math.round(sum * 100) / 100
}

export function overviewFromCache(cache: InventoryCache): InventoryOverview {
  return {
    total: inventoryTotal([
      cache.psaVault.value,
      cache.fanaticsVault.value,
      cache.fanaticsCash.value,
      cache.altVault.value,
      cache.physical.value
    ]),
    psaVault: cache.psaVault.value,
    fanaticsVault: cache.fanaticsVault.value,
    fanaticsCash: cache.fanaticsCash.value,
    altVault: cache.altVault.value,
    physical: cache.physical.value,
    updatedAt: {
      psaVault: cache.psaVault.updatedAt,
      fanaticsVault: cache.fanaticsVault.updatedAt,
      fanaticsCash: cache.fanaticsCash.updatedAt,
      altVault: cache.altVault.updatedAt,
      physical: cache.physical.updatedAt
    }
  }
}

export function inventoryFromPsa(snapshot: PsaSellingSnapshot): number | null {
  if (snapshot.status === 'empty') return 0
  if (snapshot.status === 'ready') return snapshot.reportedCost
  return null
}

export function inventoryFromFanatics(snapshot: SellingSnapshot): {
  vault: number | null
  cash: number | null
} {
  if (snapshot.status === 'empty') return { vault: 0, cash: null }
  if (snapshot.status === 'ready') {
    return {
      vault: snapshot.vaultValue,
      cash: snapshot.fanCash
    }
  }
  return { vault: null, cash: null }
}

export function inventoryFromAlt(snapshot: AltSellingSnapshot): number | null {
  if (snapshot.status === 'empty') return 0
  if (snapshot.status === 'ready') return snapshot.totalValue
  return null
}

/** Physical inventory amount: empty clears; otherwise a non-negative dollar amount. */
export function parseInventoryAmount(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return Math.round(value * 100) / 100
  if (typeof value === 'string') {
    const normalized = value.trim().replace(/\$/g, '').replace(/,/g, '')
    if (!normalized) return null
    const parsed = Number(normalized)
    if (Number.isFinite(parsed) && parsed >= 0) return Math.round(parsed * 100) / 100
  }
  return null
}
