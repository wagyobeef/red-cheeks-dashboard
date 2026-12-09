import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { parseEbayWatchCount } from './ebayWatchCount'

describe('parseEbayWatchCount', () => {
  it('ignores unscoped related-item watchCount values like 23', () => {
    const html = `
      <script>
        {"itemId":"999999999999","title":"Related","watchCount":23}
        {"itemId":"111","title":"Main card"}
      </script>
    `
    const parsed = parseEbayWatchCount(
      '111',
      'Buy It Now\nAdd to Watchlist\nItem specifics',
      html,
      'Card | eBay',
      'https://www.ebay.com/itm/111'
    )
    assert.equal(parsed.likes, null)
    assert.equal(parsed.ready, true)
  })

  it('uses the listing watchCount even when a related card also has one', () => {
    const html = `
      {"itemId":"999999999999","watchCount":23}
      {"itemId":"111","watchCount":0}
    `
    const parsed = parseEbayWatchCount(
      '111',
      'Buy It Now\nItem specifics',
      html,
      'Card | eBay',
      'https://www.ebay.com/itm/111'
    )
    assert.equal(parsed.likes, 0)
  })

  it('reads watchCount scoped to the listing item id', () => {
    const html = `{"itemId":"307325077699","watchCount":6}{"itemId":"1","watchCount":23}`
    const parsed = parseEbayWatchCount(
      '307325077699',
      'Buy It Now\nItem specifics',
      html,
      'Card | eBay',
      'https://www.ebay.com/itm/307325077699'
    )
    assert.equal(parsed.likes, 6)
  })

  it('reads visible watcher text when JSON is absent', () => {
    const parsed = parseEbayWatchCount(
      '123',
      '4 watchers\nBuy It Now\nItem specifics',
      '<html></html>',
      'Card | eBay',
      'https://www.ebay.com/itm/123'
    )
    assert.equal(parsed.likes, 4)
  })

  it('treats a loaded item page with no watcher copy as ready with null likes', () => {
    const parsed = parseEbayWatchCount(
      '123',
      'Buy It Now\nAdd to Watchlist\nItem specifics',
      '<html></html>',
      'Card | eBay',
      'https://www.ebay.com/itm/123'
    )
    assert.equal(parsed.likes, null)
    assert.equal(parsed.ready, true)
  })

  it('rejects eBay error shells', () => {
    const parsed = parseEbayWatchCount(
      '123',
      'SORRY\nSomething went wrong on our end\nPlease go back and try again.',
      '<html></html>',
      'Error Page | eBay',
      'https://www.ebay.com/itm/123'
    )
    assert.equal(parsed.ready, false)
    assert.equal(parsed.likes, null)
  })

  it('rejects eBay bot-challenge shells', () => {
    const parsed = parseEbayWatchCount(
      '123',
      'Checking your browser before you access eBay.',
      '<html></html>',
      'Pardon Our Interruption...',
      'https://www.ebay.com/splashui/challenge'
    )
    assert.equal(parsed.ready, false)
    assert.equal(parsed.likes, null)
  })
})
