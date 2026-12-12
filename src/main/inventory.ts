import {
  isInventoryStale,
  overviewFromCache,
  parseInventoryAmount,
  type InventoryOverview
} from '../shared/inventory'
import { altSellingBoard } from './altSelling'
import { hasStoredAltSession } from './alt'
import { logSafe } from './errors'
import { hasStoredFanaticsSession } from './fanatics'
import { sellingBoard } from './fanaticsSelling'
import {
  recordInventoryFromAlt,
  recordInventoryFromFanatics,
  recordInventoryFromPsa
} from './inventoryRecord'
import { readInventoryCache, saveInventoryEntry } from './inventoryStore'
import { hasStoredPsaSession, psaSellingBoard } from './psa'

const quiet = (): void => {}

export { recordInventoryFromAlt, recordInventoryFromFanatics, recordInventoryFromPsa } from './inventoryRecord'

export async function getInventoryOverview(): Promise<InventoryOverview> {
  let cache = readInventoryCache()
  const now = Date.now()
  const tasks: Promise<void>[] = []

  if (hasStoredPsaSession() && isInventoryStale(cache.psaVault.updatedAt, now)) {
    tasks.push(
      (async () => {
        try {
          const snapshot = await psaSellingBoard(true, quiet)
          recordInventoryFromPsa(snapshot)
        } catch (error) {
          logSafe(error)
        }
      })()
    )
  }

  const fanaticsStale =
    isInventoryStale(cache.fanaticsVault.updatedAt, now) || isInventoryStale(cache.fanaticsCash.updatedAt, now)
  if (hasStoredFanaticsSession() && fanaticsStale) {
    tasks.push(
      (async () => {
        try {
          const snapshot = await sellingBoard(true, quiet)
          recordInventoryFromFanatics(snapshot)
        } catch (error) {
          logSafe(error)
        }
      })()
    )
  }

  if (hasStoredAltSession() && isInventoryStale(cache.altVault.updatedAt, now)) {
    tasks.push(
      (async () => {
        try {
          const snapshot = await altSellingBoard(true, quiet)
          recordInventoryFromAlt(snapshot)
        } catch (error) {
          logSafe(error)
        }
      })()
    )
  }

  if (tasks.length > 0) await Promise.all(tasks)
  cache = readInventoryCache()
  return overviewFromCache(cache)
}

export function updatePhysicalInventory(raw: unknown): InventoryOverview {
  const value = parseInventoryAmount(raw)
  saveInventoryEntry('physical', value)
  return overviewFromCache(readInventoryCache())
}

export function parsePhysicalUpdate(input: unknown): { value: number | null } {
  const record = typeof input === 'object' && input !== null ? (input as { value?: unknown }) : {}
  return { value: parseInventoryAmount(record.value) }
}
