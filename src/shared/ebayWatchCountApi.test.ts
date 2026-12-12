import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  buildGetItemWatchCountRequest,
  EBAY_LIKES_STALE_MS,
  isEbayLikesDue,
  parseBrowseWatchCount,
  parseGetItemWatchCount,
  pickNextLikesTarget
} from './ebayWatchCountApi'

describe('parseBrowseWatchCount', () => {
  it('reads watchCount from Browse JSON', () => {
    assert.deepEqual(parseBrowseWatchCount('{"itemId":"v1|1|0","watchCount":23}'), {
      available: true,
      likes: 23
    })
  })

  it('treats explicit zero as available', () => {
    assert.deepEqual(parseBrowseWatchCount('{"itemId":"v1|1|0","watchCount":0}'), {
      available: true,
      likes: 0
    })
  })

  it('treats missing watchCount as unavailable (restricted field)', () => {
    assert.deepEqual(parseBrowseWatchCount('{"itemId":"v1|1|0"}'), {
      available: false,
      likes: null
    })
  })
})

describe('parseGetItemWatchCount', () => {
  it('reads WatchCount from GetItem XML', () => {
    const xml =
      '<?xml version="1.0"?><GetItemResponse><Ack>Success</Ack><Item><WatchCount>7</WatchCount></Item></GetItemResponse>'
    assert.equal(parseGetItemWatchCount(xml), 7)
  })

  it('treats missing WatchCount as 0 on success', () => {
    const xml = '<?xml version="1.0"?><GetItemResponse><Ack>Success</Ack><Item><ItemID>1</ItemID></Item></GetItemResponse>'
    assert.equal(parseGetItemWatchCount(xml), 0)
  })

  it('throws on Failure Ack', () => {
    const xml =
      '<?xml version="1.0"?><GetItemResponse><Ack>Failure</Ack><Errors><LongMessage>Invalid item</LongMessage></Errors></GetItemResponse>'
    assert.throws(() => parseGetItemWatchCount(xml), /Invalid item/)
  })

  it('builds IncludeWatchCount request', () => {
    assert.match(buildGetItemWatchCountRequest('123'), /<ItemID>123<\/ItemID>/)
    assert.match(buildGetItemWatchCountRequest('123'), /<IncludeWatchCount>true<\/IncludeWatchCount>/)
  })
})

describe('likes schedule', () => {
  it('marks updatedAt older than 6h as due', () => {
    const now = 50_000_000
    assert.equal(isEbayLikesDue(now - EBAY_LIKES_STALE_MS, now), true)
    assert.equal(isEbayLikesDue(now - EBAY_LIKES_STALE_MS + 1, now), false)
    assert.equal(isEbayLikesDue(0, now), true)
  })

  it('picks oldest due listing', () => {
    const queue = [
      { id: 'b', ebayItemId: '2' },
      { id: 'a', ebayItemId: '1' },
      { id: 'c', ebayItemId: '3' }
    ]
    const likes = {
      a: { updatedAt: 100 },
      b: { updatedAt: 50 },
      c: { updatedAt: Date.now() }
    }
    const picked = pickNextLikesTarget(queue, likes, [], 0, Date.now())
    assert.equal(picked?.target.id, 'b')
    assert.equal(picked?.fromRetry, false)
  })

  it('interleaves retry queue on odd ticks without requiring stale updatedAt', () => {
    const now = Date.now()
    const queue = [
      { id: 'fresh', ebayItemId: '1' },
      { id: 'broken', ebayItemId: '2' }
    ]
    const likes = {
      fresh: { updatedAt: now },
      broken: { updatedAt: now }
    }
    const retry = ['broken']
    const odd = pickNextLikesTarget(queue, likes, retry, 1, now)
    assert.equal(odd?.target.id, 'broken')
    assert.equal(odd?.fromRetry, true)
    assert.deepEqual(retry, [])

    const even = pickNextLikesTarget(queue, likes, ['broken'], 0, now)
    // Even tick with nothing due falls through to retry.
    assert.equal(even?.target.id, 'broken')
  })

  it('skips retry ids when picking oldest due so errors do not block others', () => {
    const now = Date.now()
    const queue = [
      { id: 'broken', ebayItemId: '1' },
      { id: 'stale', ebayItemId: '2' }
    ]
    const likes = {
      broken: { updatedAt: 1 },
      stale: { updatedAt: 2 }
    }
    const picked = pickNextLikesTarget(queue, likes, ['broken'], 0, now)
    assert.equal(picked?.target.id, 'stale')
    assert.equal(picked?.fromRetry, false)
  })
})
