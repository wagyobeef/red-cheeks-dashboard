import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  chunkIds,
  isCompsDue,
  mergeCompsMetrics,
  parseCompsDemand,
  parseCompsWatchers,
  quotaUsedFromHeaders
} from './compsApi'

describe('comps api', () => {
  it('reads views and watchers from the demand response', () => {
    const parsed = parseCompsDemand({
      ok: true,
      items: [
        {
          item_id: '355684588782',
          found: true,
          watchers: 176,
          watchers_24h: 4,
          views_24h: 68,
          complete: true
        },
        { item_id: '999999999999', found: false, views_24h: null }
      ]
    })
    assert.deepEqual(parsed.get('355684588782'), {
      views24h: 68,
      totalWatchers: 176,
      watchers1d: 4,
      complete: true
    })
    assert.equal(parsed.has('999999999999'), false)
  })

  it('reads watcher history windows', () => {
    const parsed = parseCompsWatchers({
      ok: true,
      items: [
        {
          item_id: '146631061476',
          watchers: 134,
          has_history: true,
          new_watchers_1d: 4,
          new_watchers_7d: 32,
          found: true
        }
      ]
    })
    assert.deepEqual(parsed.get('146631061476'), {
      totalWatchers: 134,
      watchers1d: 4,
      watchers7d: 32
    })
  })

  it('prefers watcher history for the 1 day and 7 day counts', () => {
    assert.deepEqual(
      mergeCompsMetrics(
        { views24h: 12, totalWatchers: 20, watchers1d: 1 },
        { totalWatchers: 21, watchers1d: 3, watchers7d: 9 }
      ),
      { views24h: 12, totalWatchers: 20, watchers1d: 3, watchers7d: 9 }
    )
  })

  it('batches ids and refreshes only after six hours', () => {
    assert.deepEqual(chunkIds(['1', '2', '3', '4', '5'], 2), [['1', '2'], ['3', '4'], ['5']])
    const now = Date.UTC(2026, 11, 21, 12)
    assert.equal(isCompsDue(now - 5 * 60 * 60 * 1000, now), false)
    assert.equal(isCompsDue(now - 6 * 60 * 60 * 1000, now), true)
    assert.equal(isCompsDue(null, now), true)
  })

  it('reads monthly usage from the quota header', () => {
    const headers = new Headers({ 'X-Quota-Used': '42' })
    assert.equal(quotaUsedFromHeaders(headers), 42)
    assert.equal(quotaUsedFromHeaders(new Headers()), null)
  })
})
