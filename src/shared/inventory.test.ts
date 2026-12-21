import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  emptyInventoryCache,
  INVENTORY_STALE_MS,
  inventoryFromAlt,
  inventoryFromFanatics,
  inventoryFromPsa,
  inventoryTotal,
  isInventoryStale,
  overviewFromCache,
  parseInventoryAmount
} from './inventory'

describe('inventory helpers', () => {
  it('marks missing or old timestamps as stale', () => {
    const now = Date.UTC(2026, 0, 2)
    assert.equal(isInventoryStale(0, now), true)
    assert.equal(isInventoryStale(now - INVENTORY_STALE_MS, now), true)
    assert.equal(isInventoryStale(now - INVENTORY_STALE_MS + 1, now), false)
  })

  it('sums available inventory amounts and ignores nulls', () => {
    assert.equal(inventoryTotal([10, null, 2.255, undefined]), 12.26)
    assert.equal(inventoryTotal([null, null]), null)
  })

  it('builds an overview total from the cache', () => {
    const cache = emptyInventoryCache()
    cache.psaVault = { value: 100, updatedAt: 1 }
    cache.fanaticsVault = { value: 50, updatedAt: 1 }
    cache.fanaticsCash = { value: 5.5, updatedAt: 1 }
    cache.altVault = { value: 20, updatedAt: 1 }
    cache.physical = { value: 10, updatedAt: 1 }
    assert.deepEqual(overviewFromCache(cache).total, 185.5)
  })

  it('parses physical amounts and clears blanks', () => {
    assert.equal(parseInventoryAmount('12.50'), 12.5)
    assert.equal(parseInventoryAmount('$1,200'), 1200)
    assert.equal(parseInventoryAmount('0'), 0)
    assert.equal(parseInventoryAmount(''), null)
    assert.equal(parseInventoryAmount('nope'), null)
  })
})

describe('inventory extractors', () => {
  it('reads PSA reported cost from ready and empty boards', () => {
    assert.equal(inventoryFromPsa({ status: 'signed-out' }), null)
    assert.equal(inventoryFromPsa({ status: 'empty', message: 'None' }), 0)
    assert.equal(
      inventoryFromPsa({
        status: 'ready',
        reportedCost: 321.5,
        cardCount: 2,
        pendingSalesTotal: 0,
        likesUpdatedAt: null,
        compsRequestsThisMonth: 0,
        compsUpdatedAt: null,
        compsApiKeySaved: false,
        compsError: null,
        vaulted: [],
        inbound: [],
        pending: []
      }),
      321.5
    )
  })

  it('reads Fanatics vault value and cash from a ready board', () => {
    assert.deepEqual(inventoryFromFanatics({ status: 'signed-out' }), { vault: null, cash: null })
    assert.deepEqual(inventoryFromFanatics({ status: 'empty', message: 'None' }), { vault: 0, cash: null })
    assert.deepEqual(
      inventoryFromFanatics({
        status: 'ready',
        fanCash: 12.34,
        vaultValue: 80,
        pendingShipmentValue: 0,
        totalValue: 92.34,
        cardCount: 1,
        pendingSalesTotal: 0,
        pendingProfit: null,
        listed: [],
        pending: [],
        shipping: [],
        unlisted: []
      }),
      { vault: 80, cash: 12.34 }
    )
  })

  it('reads Alt total value from ready and empty boards', () => {
    assert.equal(inventoryFromAlt({ status: 'error', message: 'Nope' }), null)
    assert.equal(inventoryFromAlt({ status: 'empty', message: 'None' }), 0)
    assert.equal(
      inventoryFromAlt({
        status: 'ready',
        totalValue: 112,
        cardCount: 3,
        pendingSalesTotal: 50,
        listed: [],
        pending: [],
        unlisted: []
      }),
      112
    )
  })
})
