import {
  inventoryFromAlt,
  inventoryFromFanatics,
  inventoryFromPsa
} from '../shared/inventory'
import type { AltSellingSnapshot } from '../shared/altSelling'
import type { SellingSnapshot } from '../shared/fanaticsSelling'
import type { PsaSellingSnapshot } from '../shared/psaSelling'
import { saveInventoryEntries, saveInventoryEntry } from './inventoryStore'

export function recordInventoryFromPsa(snapshot: PsaSellingSnapshot): void {
  const value = inventoryFromPsa(snapshot)
  if (value === null) return
  saveInventoryEntry('psaVault', value)
}

export function recordInventoryFromFanatics(snapshot: SellingSnapshot): void {
  const extracted = inventoryFromFanatics(snapshot)
  const updates: { fanaticsVault?: number | null; fanaticsCash?: number | null } = {}
  if (extracted.vault !== null) updates.fanaticsVault = extracted.vault
  if (extracted.cash !== null) updates.fanaticsCash = extracted.cash
  if (Object.keys(updates).length === 0) return
  saveInventoryEntries(updates)
}

export function recordInventoryFromAlt(snapshot: AltSellingSnapshot): void {
  const value = inventoryFromAlt(snapshot)
  if (value === null) return
  saveInventoryEntry('altVault', value)
}
