import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  altBuyNowFresh,
  altCardGradeKey,
  altListingIdFromUrl,
  applyWatcherFlags,
  altItemUrl,
  altListingUrl,
  buildAltBoard,
  chooseWatchingIds,
  isAltCardUrl,
  isAltListingUrl,
  parseActiveAuctionCycles,
  lowerAltBuyNow,
  lowestAltBuyNow,
  parseAltActiveListings,
  parseAltLiveExternalBuyNow,
  parseAltLowestBuyNow,
  parseAltPublicListingCert,
  parseAltPublicListingIdentity,
  parseMyAuction,
  parseStytchSession,
  parseWatchToggle,
  parseWatcherFlags,
  watchingCandidates,
  withAltPremium,
  WATCHING_SAMPLE_LIMIT,
  type AltNote,
  type ParsedAltLot
} from './alt'

function lot(overrides: Partial<ParsedAltLot> = {}): ParsedAltLot {
  return {
    id: 'lot-1',
    name: 'Charizard',
    url: altListingUrl('lot-1'),
    status: 'winning',
    hasBid: true,
    watching: false,
    currentBid: 120,
    maxBid: 180,
    auctionCycleId: 'cycle-1',
    ...overrides
  }
}

describe('alt auctions', () => {
  it('adds the 20% buyer’s premium and rounds to cents', () => {
    assert.equal(withAltPremium(100), 120)
    assert.equal(withAltPremium(10.01), 12.01)
  })

  it('reads bids and watched lots from the current bids payload', () => {
    const lots = parseMyAuction({
      data: {
        myAuction: [
          {
            listingId: 'win-1',
            status: 'WINNING',
            currentBid: 100,
            userMaxBid: '150',
            auctionCycleId: 'cycle-1',
            itemDetails: { itemName: 'Pikachu PSA 10' }
          },
          {
            listingId: 'out-1',
            status: 'OUTBID',
            currentBid: 40,
            userMaxBid: 25,
            auctionCycleId: 'cycle-1',
            itemDetails: { itemName: 'Blastoise' }
          },
          {
            listingId: 'watch-1',
            status: 'WATCHING',
            currentBid: 10,
            userMaxBid: null,
            auctionCycleId: 'cycle-1',
            itemDetails: { itemName: 'Venusaur' }
          },
          {
            listingId: 'skip',
            status: 'CLOSED',
            currentBid: 5,
            itemDetails: { itemName: 'Gone' }
          }
        ]
      }
    })

    assert.equal(lots.length, 3)
    assert.equal(lots[0]?.currentBid, 120)
    assert.equal(lots[0]?.maxBid, 180)
    assert.equal(lots[0]?.url, altListingUrl('win-1'))
    assert.equal(lots[1]?.status, 'outbid')
    assert.equal(lots[1]?.maxBid, 30)
    assert.equal(lots[2]?.watching, true)
    assert.equal(lots[2]?.hasBid, false)
    assert.equal(lots[2]?.maxBid, null)
  })

  it('reads a listing id and cert from an Alt auction listing', () => {
    assert.equal(altListingIdFromUrl(altListingUrl('win-1')), 'win-1')
    assert.equal(altListingIdFromUrl('https://www.alt.xyz/item/win-1'), null)
    assert.deepEqual(
      parseAltPublicListingCert({
        data: {
          publicListing: {
            publicListing: {
              items: [
                {
                  attributes: { certNumber: ' 116890744 ', gradeNumber: '10.0', gradingCompany: 'PSA' }
                }
              ]
            }
          }
        }
      }),
      { certNumber: '116890744', grader: 'psa' }
    )
    assert.equal(parseAltPublicListingCert({ data: { publicListing: { publicListing: { items: [] } } } }), null)
  })

  it('reads the lowest Alt buy-it-now for a cert and treats a day-old check as stale', () => {
    assert.deepEqual(
      parseAltPublicListingIdentity({
        data: {
          publicListing: {
            publicListing: {
              items: [
                {
                  attributes: { certNumber: '116890744', gradeNumber: '10.0', gradingCompany: 'PSA' },
                  asset: { id: 'bc515277-f84a-4e91-8fde-343a95e60b1c' }
                }
              ]
            }
          }
        }
      }),
      {
        certNumber: '116890744',
        assetId: 'bc515277-f84a-4e91-8fde-343a95e60b1c',
        gradingCompany: 'PSA',
        gradeKey: 'bc515277-f84a-4e91-8fde-343a95e60b1c|PSA|10.0'
      }
    )
    assert.equal(altCardGradeKey('bc515277-f84a-4e91-8fde-343a95e60b1c', 'psa', '10.0'), 'bc515277-f84a-4e91-8fde-343a95e60b1c|PSA|10.0')
    assert.equal(
      parseAltLowestBuyNow({
        data: { cert: { lowestPricePublicListing: { type: 'LISTING', listPrice: '2300.000000' } } }
      }),
      2300
    )
    assert.equal(parseAltLowestBuyNow({ data: { cert: { lowestPricePublicListing: { type: 'AUCTION', listPrice: '100' } } } }), null)
    assert.equal(altBuyNowFresh(1_000, 1_000 + 23 * 60 * 60 * 1000), true)
    assert.equal(altBuyNowFresh(1_000, 1_000 + 24 * 60 * 60 * 1000), false)
    const listings = parseAltActiveListings({
      data: {
        asset: {
          activeListings: [
            {
              type: 'LISTING',
              listPrice: '640.000000',
              items: [{ attributes: { gradeNumber: '10.0', gradingCompany: 'PSA' } }]
            },
            {
              type: 'LISTING',
              listPrice: '600.000000',
              items: [{ attributes: { gradeNumber: '10', gradingCompany: 'psa' } }]
            },
            {
              type: 'AUCTION',
              listPrice: '20.000000',
              items: [{ attributes: { gradeNumber: '10.0', gradingCompany: 'PSA' } }]
            },
            {
              type: 'LISTING',
              listPrice: '220.000000',
              items: [{ attributes: { gradeNumber: '9.5', gradingCompany: 'BGS' } }]
            }
          ]
        }
      }
    })
    assert.equal(lowestAltBuyNow(listings ?? [], 'PSA', '10.0'), 600)
    assert.equal(lowestAltBuyNow(listings ?? [], 'CGC', '10.5'), null)
    assert.equal(parseAltActiveListings({ data: { asset: null } }), null)
    assert.equal(
      parseAltLiveExternalBuyNow({
        data: {
          asset: {
            liveExternalTransactions: [
              { auctionHouse: 'eBay', buyItNowPrice: 2500 },
              { auctionHouse: 'eBay', buyItNowPrice: 1499.99 },
              { auctionHouse: 'eBay', buyItNowPrice: null, auctionInfo: { highestBid: 262 } },
              { auctionHouse: 'Fanatics Collect', buyItNowPrice: 3500 }
            ]
          }
        }
      }),
      1499.99
    )
    assert.equal(parseAltLiveExternalBuyNow({ data: { asset: { liveExternalTransactions: [] } } }), null)
    assert.equal(parseAltLiveExternalBuyNow({ data: { asset: null } }), undefined)
    assert.equal(lowerAltBuyNow(2300, 1973.15), 1973.15)
    assert.equal(lowerAltBuyNow(null, 1499.99), 1499.99)
  })

  it('picks this week’s extended auction over the overlapping live cycle', () => {
    const cycles = parseActiveAuctionCycles({
      data: {
        liveAuctionCycle: null,
        currentAuctionCycle: { auctionCycle: { id: 1663 } },
        auctionCycles: [
          { id: 3709, name: 'Oct 16 - Oct 29, 2026', state: 'IN_EXTENDED_BIDDING', expiresAt: '2026-10-30T04:03:20.862359+00:00' },
          { id: 3710, name: 'Oct 23 - Nov 05, 2026', state: 'LIVE', expiresAt: '2026-11-06T02:00:00+00:00' },
          { id: 1, name: 'Preview', state: 'PREVIEW', expiresAt: '2026-11-13T02:00:00+00:00' }
        ]
      }
    })
    assert.deepEqual(cycles.ids, ['3709'])
    assert.equal(cycles.name, 'Oct 16 - Oct 29, 2026')
  })

  it('keeps this week’s lots and drops the overlapping next cycle', () => {
    const lots = parseMyAuction({
      data: {
        myAuction: [
          {
            listingId: 'out-1',
            status: 'OUTBID',
            currentBid: '230.000000',
            userMaxBid: 220,
            auctionCycleId: 3709,
            itemDetails: { itemName: 'Blastoise' }
          },
          {
            listingId: 'win-1',
            status: 'WINNING',
            currentBid: '195.000000',
            userMaxBid: 400,
            auctionCycleId: 3709,
            itemDetails: { itemName: 'Tyranitar' }
          },
          {
            listingId: 'watch-next',
            status: 'WATCHING',
            currentBid: 10,
            userMaxBid: null,
            auctionCycleId: 3710,
            itemDetails: { itemName: 'Next cycle' }
          }
        ]
      }
    })
    assert.equal(lots.length, 3)
    assert.equal(lots[0]?.auctionCycleId, '3709')
    assert.equal(lots[0]?.currentBid, 276)
    assert.equal(lots[1]?.maxBid, 480)
    assert.equal(lots[2]?.auctionCycleId, '3710')

    const board = buildAltBoard(lots, {}, ['watch-next'], {
      ids: ['3709'],
      name: 'Oct 16 - Oct 29, 2026'
    })
    assert.equal(board.status, 'ready')
    if (board.status !== 'ready') return
    assert.equal(board.winningCount, 1)
    assert.equal(board.outbidCount, 1)
    assert.equal(board.watchingCount, 0)
    assert.deepEqual(
      board.sections.map((section) => [section.title, section.items.map((item) => item.name)]),
      [
        ['Winning', ['Tyranitar']],
        ['Losing', ['Blastoise']]
      ]
    )
  })

  it('applies watch flags from Alt', () => {
    const flags = parseWatcherFlags({
      data: { universalWatcherCounts: [{ sourceId: 'win-1', watching: true }, { sourceId: 'watch-1', watching: false }] }
    })
    const lots = applyWatcherFlags(
      [lot({ id: 'win-1', watching: false }), lot({ id: 'watch-1', status: 'watching', hasBid: false, watching: true, maxBid: null })],
      flags
    )
    assert.equal(lots[0]?.watching, true)
    assert.equal(lots[1]?.watching, false)
  })

  it('keeps the watched sample until refresh and tops up to the limit', () => {
    const eligible = ['a', 'b', 'c', 'd']
    const kept = chooseWatchingIds(eligible, ['c', 'a', 'missing', 'c'], false, () => 0)
    assert.deepEqual(kept.slice(0, 2), ['c', 'a'])
    assert.equal(kept.length, 4)
    assert.deepEqual(new Set(kept), new Set(eligible))
    const first = chooseWatchingIds(eligible, [], true, () => 0)
    const second = chooseWatchingIds(eligible, [], true, () => 0)
    assert.deepEqual(first, second)
    assert.equal(first.length, 4)
    const many = Array.from({ length: WATCHING_SAMPLE_LIMIT + 5 }, (_, index) => `lot-${index}`)
    assert.equal(chooseWatchingIds(many, [], true, () => 0.5).length, WATCHING_SAMPLE_LIMIT)
    assert.equal(chooseWatchingIds(['a', 'b'], ['missing'], false, () => 0).length, 2)
  })

  it('reads a watch toggle result', () => {
    assert.deepEqual(parseWatchToggle({ data: { toggleUnviersalWatchlist: { result: { watching: false } } } }), {
      ok: true,
      watching: false
    })
    assert.deepEqual(
      parseWatchToggle({ data: { toggleUnviersalWatchlist: { error: { message: 'Sign in again.' } } } }),
      { ok: false, message: 'Sign in again.' }
    )
  })

  it('sorts sections by max bid and keeps the watched sample in Watching', () => {
    const notes: Record<string, AltNote> = {
      pin: { marketPrice: 500, placement: 'pinned' },
      hide: { marketPrice: null, placement: 'hidden' }
    }
    const lots = [
      lot({ id: 'low', name: 'Low', maxBid: 50, currentBid: 24 }),
      lot({ id: 'high', name: 'High', maxBid: 200, currentBid: 60 }),
      lot({ id: 'out', name: 'Out', status: 'outbid', maxBid: 90, currentBid: 120 }),
      lot({ id: 'pin', name: 'Pinned outbid', status: 'outbid', maxBid: 40, currentBid: 80, watching: true }),
      lot({ id: 'hide', name: 'Hidden winner', maxBid: 300, currentBid: 100 }),
      lot({ id: 'seen', name: 'Seen', status: 'watching', hasBid: false, watching: true, currentBid: 80, maxBid: null }),
      lot({ id: 'other', name: 'Other watch', status: 'watching', hasBid: false, watching: true, currentBid: 20, maxBid: null }),
      lot({ id: 'old', name: 'Old cycle', auctionCycleId: 'cycle-old' })
    ]

    const board = buildAltBoard(
      lots,
      notes,
      ['seen'],
      { ids: ['cycle-1'], name: 'October Auction' },
      { high: 2300, low: null }
    )
    assert.equal(board.status, 'ready')
    if (board.status !== 'ready') return
    assert.equal(board.auctionName, 'October Auction')
    assert.equal(board.winningCount, 3)
    assert.equal(board.outbidCount, 2)
    assert.equal(board.watchingCount, 3)
    assert.equal(board.winningCurrentTotal, 184)
    assert.equal(board.winningMaxTotal, 550)
    assert.deepEqual(
      board.sections.map((section) => [section.title, section.items.map((item) => item.name)]),
      [
        ['Pinned', ['Pinned outbid']],
        ['Winning', ['High', 'Low']],
        ['Losing', ['Out']],
        ['Watching', ['Seen']],
        ['Hidden', ['Hidden winner']]
      ]
    )
    assert.equal(board.sections[0]?.items[0]?.marketPrice, 500)
    assert.equal(board.sections[1]?.items[0]?.lowestBuyNow, 2300)
    assert.equal(board.sections[1]?.items[1]?.lowestBuyNow, null)
    assert.equal(board.sections[3]?.refresh, true)
    assert.deepEqual(watchingCandidates(lots.filter((item) => item.auctionCycleId === 'cycle-1'), notes), ['seen', 'other'])
  })

  it('keeps the cheapest watched listing for each title', () => {
    const lots = [
      lot({ id: 'mew-high', name: 'Expedition Holo Mew', status: 'watching', hasBid: false, watching: true, currentBid: 80, maxBid: null }),
      lot({ id: 'mew-low', name: 'Expedition Holo Mew', status: 'watching', hasBid: false, watching: true, currentBid: 20, maxBid: null }),
      lot({ id: 'mew-mid', name: 'Expedition Holo Mew', status: 'watching', hasBid: false, watching: true, currentBid: 40, maxBid: null }),
      lot({ id: 'other', name: 'Other watch', status: 'watching', hasBid: false, watching: true, currentBid: 50, maxBid: null })
    ]
    assert.deepEqual(watchingCandidates(lots, {}), ['mew-low', 'other'])
  })

  it('keeps Watching available when the sample is empty', () => {
    const lots = [lot({ id: 'watch', name: 'Watched', status: 'watching', hasBid: false, watching: true, currentBid: 12, maxBid: null })]
    const board = buildAltBoard(lots, {}, [], { ids: ['cycle-1'], name: null })
    assert.equal(board.status, 'ready')
    if (board.status !== 'ready') return
    assert.deepEqual(
      board.sections.map((section) => [section.id, section.items.length]),
      [['watching', 0]]
    )
  })

  it('reads the Stytch session from the nested authenticate payload', () => {
    assert.deepEqual(
      parseStytchSession({ data: { session_token: 'opaque-token', session_jwt: 'header.payload.sig' } }),
      { sessionToken: 'opaque-token', sessionJwt: 'header.payload.sig' }
    )
    assert.deepEqual(parseStytchSession({ session_token: 'opaque-token', session_jwt: 'header.payload.sig' }), {
      sessionToken: 'opaque-token',
      sessionJwt: 'header.payload.sig'
    })
    assert.equal(parseStytchSession({ data: { status_code: 200 } }), null)
  })

  it('accepts Alt listing urls only', () => {
    assert.equal(isAltListingUrl(altListingUrl('lot-1')), true)
    assert.equal(isAltListingUrl('https://www.alt.xyz/exchange/select-listing?ids=lot-1'), true)
    assert.equal(isAltListingUrl('https://www.alt.xyz/liquid-auctions/current-bids'), false)
    assert.equal(isAltListingUrl('https://www.fanaticscollect.com/weekly/lot-1'), false)
    assert.equal(isAltCardUrl(altItemUrl('card-1')), true)
    assert.equal(isAltCardUrl(altListingUrl('lot-1')), true)
    assert.equal(isAltCardUrl('https://www.alt.xyz/item/'), false)
  })
})
