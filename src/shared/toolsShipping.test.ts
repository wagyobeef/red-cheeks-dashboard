import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  allocateShipping,
  computeShippingRows,
  emptyShippingState,
  formatCopyAmount,
  loadSelectedTool,
  parseMoney,
  parseShippingState,
  saveSelectedTool,
  serializeShippingState,
  type ShippingState
} from './toolsShipping'

class MemoryStorage implements Storage {
  private data = new Map<string, string>()
  get length(): number {
    return this.data.size
  }
  clear(): void {
    this.data.clear()
  }
  getItem(key: string): string | null {
    return this.data.has(key) ? this.data.get(key)! : null
  }
  key(index: number): string | null {
    return [...this.data.keys()][index] ?? null
  }
  removeItem(key: string): void {
    this.data.delete(key)
  }
  setItem(key: string, value: string): void {
    this.data.set(key, String(value))
  }
}

describe('parseMoney', () => {
  it('parses plain, currency, and comma amounts', () => {
    assert.equal(parseMoney('12.5'), 12.5)
    assert.equal(parseMoney('$1,200.00'), 1200)
    assert.equal(parseMoney(''), null)
    assert.equal(parseMoney('abc'), null)
  })
})

describe('allocateShipping', () => {
  it('splits shipping by card cost share', () => {
    assert.deepEqual(allocateShipping(30, [100, 200]), [10, 20])
  })

  it('returns zeros when total shipping or cost sum is empty', () => {
    assert.deepEqual(allocateShipping(0, [100, 200]), [0, 0])
    assert.deepEqual(allocateShipping(30, [0, 0]), [0, 0])
    assert.deepEqual(allocateShipping(30, []), [])
  })
})

describe('computeShippingRows', () => {
  it('adds shipping into the per-card total', () => {
    const state: ShippingState = {
      totalShippingText: '30',
      rows: [
        { id: 'a', title: 'Card A', costText: '100' },
        { id: 'b', title: 'Card B', costText: '200' }
      ]
    }
    const rows = computeShippingRows(state)
    assert.equal(rows[0]?.shipping, 10)
    assert.equal(rows[0]?.total, 110)
    assert.equal(rows[1]?.shipping, 20)
    assert.equal(rows[1]?.total, 220)
  })
})

describe('formatCopyAmount', () => {
  it('formats two decimal places', () => {
    assert.equal(formatCopyAmount(10), '10.00')
    assert.equal(formatCopyAmount(10.456), '10.46')
  })
})

describe('persistence', () => {
  it('round-trips shipping state and selected tool', () => {
    const state = emptyShippingState()
    state.totalShippingText = '42.5'
    state.rows[0] = { id: 'row-1', title: 'Pikachu', costText: '80' }
    const restored = parseShippingState(serializeShippingState(state))
    assert.equal(restored.totalShippingText, '42.5')
    assert.equal(restored.rows[0]?.title, 'Pikachu')
    assert.equal(restored.rows[0]?.costText, '80')

    const storage = new MemoryStorage()
    assert.equal(loadSelectedTool(storage), 'alt-shipping')
    saveSelectedTool('alt-shipping', storage)
    assert.equal(loadSelectedTool(storage), 'alt-shipping')
  })

  it('falls back to an empty row for bad JSON', () => {
    const state = parseShippingState('{not json')
    assert.equal(state.rows.length, 1)
    assert.equal(state.totalShippingText, '')
  })
})
