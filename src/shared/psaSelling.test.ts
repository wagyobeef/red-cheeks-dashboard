import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  buildPsaSellingBoard,
  isProcessingPayout,
  parseCollectorsDate,
  parsePsaCollectionCsv,
  parsePsaSoldItems,
  parsePsaVaultItems,
  psaCardUrl,
  psaTitleWithGrade,
  sortPsaVaultedCards,
  psaConsignmentFee,
  psaProjectedPayout,
  vaultedDaysByCertFromCsv,
  type PsaVaultItem,
  type PsaVaultedCard
} from './psaSelling'

const NOW = Date.parse('2026-12-02T18:00:00Z')

function item(overrides: Partial<PsaVaultItem> = {}): PsaVaultItem {
  return {
    id: 'item-1',
    name: 'Charizard PSA 10',
    url: 'https://app.collectors.com/collection/item/item-1',
    listingPrice: null,
    likes: null,
    vaultedDay: Math.floor(Date.parse('2026-11-22T00:00:00Z') / 86_400_000),
    listed: false,
    ebayItemId: null,
    certNumber: null,
    ...overrides
  }
}

describe('psa payout', () => {
  it('applies the published eBay consignment tiers', () => {
    assert.equal(psaConsignmentFee(50), 9.5)
    assert.equal(psaProjectedPayout(50), 40.5)
    assert.equal(psaConsignmentFee(200), 26)
    assert.equal(psaProjectedPayout(200), 174)
    assert.equal(psaConsignmentFee(800), 96)
    assert.equal(psaConsignmentFee(1500), 150)
    assert.equal(psaConsignmentFee(3000), 270)
    assert.equal(psaConsignmentFee(8000), 560)
    assert.equal(psaConsignmentFee(25000), 1250)
  })
})

describe('psa parsers', () => {
  it('reads nested vault and sold payloads', () => {
    const vaulted = parsePsaVaultItems(
      {
        data: {
          items: [
            { id: 'a', name: 'Pikachu', vaultedDate: '2026-11-20', likes: 4 },
            { id: 'b', title: 'Mewtwo', createdAt: '2026-11-01' }
          ]
        }
      },
      false
    )
    assert.equal(vaulted.length, 2)
    assert.equal(vaulted[0]?.name, 'Pikachu')
    assert.equal(vaulted[0]?.likes, 4)

    const sold = parsePsaSoldItems({
      results: [{ id: 's1', displayName: 'Sold Card', proceeds: 120, status: 'Processing Payout' }]
    })
    assert.equal(sold[0]?.proceeds, 120)
    assert.equal(isProcessingPayout(sold[0]?.status ?? ''), true)
  })

  it('parses the Collectors CSV export into vaulted, listed, and pending sold rows', () => {
    const csv = [
      'Item Status,Item,Cert Number,Vault Status,Vaulted Date,Days Vaulted,Listing Status,Listing Price,Sold Status,Sold Proceeds',
      'Active,Vaulted Card,111,Vaulted,07/23/2026,132,-,-,-,-',
      'Active,Listed Card,222,Vaulted,07/24/2026,131,Fixed Price,1499.99,-,-',
      'Previously Owned,Pending Card,333,-,-,-,Fixed Price,299.99,Processing Payout,260.99',
      'Active,Unvaulted Card,444,Unvaulted,-,-,-,-,-,-'
    ].join('\n')
    const parsed = parsePsaCollectionCsv(csv)
    assert.equal(parsed.vaulted.length, 2)
    assert.equal(parsed.listed.length, 1)
    assert.equal(parsed.listed[0]?.id, '222')
    assert.equal(parsed.listed[0]?.listingPrice, 1499.99)
    assert.equal(parsed.sold.length, 1)
    assert.equal(parsed.sold[0]?.status, 'Processing Payout')
    assert.equal(parsed.sold[0]?.proceeds, 260.99)
    assert.equal(parseCollectorsDate('07/23/2026'), Math.floor(Date.UTC(2026, 6, 23) / 86_400_000))
    assert.equal(psaCardUrl('111'), 'https://app.collectors.com/collection/111')
    assert.deepEqual(vaultedDaysByCertFromCsv(csv), {
      '111': Math.floor(Date.UTC(2026, 6, 23) / 86_400_000),
      '222': Math.floor(Date.UTC(2026, 6, 24) / 86_400_000)
    })
  })
})

describe('psa collectors api naming', () => {
  it('keeps collectors item ids in card urls', () => {
    assert.equal(psaCardUrl('281224973'), 'https://app.collectors.com/collection/281224973')
  })
})

describe('buildPsaSellingBoard', () => {
  it('sorts listed first then by purchase price and computes margin from projected payout', () => {
    const board = buildPsaSellingBoard(
      [
        item({ id: 'u1', name: 'Unlisted High', listingPrice: null }),
        item({ id: 'u2', name: 'Unlisted Low', listingPrice: null })
      ],
      [
        item({
          id: 'l1',
          name: 'Listed Card',
          listed: true,
          listingPrice: 200,
          totalWatchers: 7,
          certNumber: '12345678'
        })
      ],
      [
        {
          id: 's1',
          name: 'Pending',
          proceeds: 90,
          status: 'Processing Payout',
          certNumber: '999',
          listingPrice: 110
        },
        { id: 's2', name: 'Done', proceeds: 40, status: 'Paid' }
      ],
      {
        l1: { purchasePrice: 100 },
        u1: { purchasePrice: 80 },
        u2: { purchasePrice: 20 },
        s1: { purchasePrice: 50 }
      },
      NOW
    )

    assert.equal(board.status, 'ready')
    if (board.status !== 'ready') return
    assert.equal(board.cardCount, 3)
    assert.equal(board.reportedCost, 200)
    assert.equal(board.pendingSalesTotal, 90)
    assert.deepEqual(
      board.pending.map((card) => [
        card.id,
        card.certNumber,
        card.purchasePrice,
        card.listingPrice,
        card.payout,
        card.margin
      ]),
      [['s1', '999', 50, 110, 90, 40]]
    )
    assert.deepEqual(
      board.vaulted.map((card) => [
        card.id,
        card.listed,
        card.certNumber,
        card.purchasePrice,
        card.projectedPayout,
        card.margin,
        card.likes
      ]),
      [
        ['l1', true, '12345678', 100, 174, 74, 7],
        ['u1', false, null, 80, null, null, null],
        ['u2', false, null, 20, null, null, null]
      ]
    )
    assert.equal(board.vaulted[0]?.daysVaulted, 10)
  })

  it('sorts listed cards by listing price descending', () => {
    const board = buildPsaSellingBoard(
      [],
      [
        item({ id: 'l1', name: 'Listed Mid', listed: true, listingPrice: 200 }),
        item({ id: 'l2', name: 'Listed High', listed: true, listingPrice: 300 }),
        item({ id: 'l3', name: 'Listed Low', listed: true, listingPrice: 100 })
      ],
      [],
      {},
      NOW
    )

    assert.equal(board.status, 'ready')
    if (board.status !== 'ready') return
    assert.deepEqual(
      board.vaulted.map((card) => [card.id, card.listingPrice]),
      [
        ['l2', 300],
        ['l1', 200],
        ['l3', 100]
      ]
    )
  })

  it('fills an empty purchase price from the cost PSA attached to the item', () => {
    const board = buildPsaSellingBoard(
      [
        item({ id: 'psa-buy', name: 'Bought from PSA', costBasis: 222.5 }),
        item({ id: 'edited', name: 'Edited cost', costBasis: 300 }),
        item({ id: 'cleared', name: 'Cleared cost', costBasis: 150 }),
        item({ id: 'none', name: 'No cost', costBasis: null })
      ],
      [],
      [
        {
          id: 'sold-psa',
          name: 'Sold PSA purchase',
          proceeds: 200,
          status: 'Processing Payout',
          costBasis: 120
        }
      ],
      {
        edited: { purchasePrice: 275 },
        cleared: { purchasePrice: null, cleared: true }
      },
      NOW,
      null,
      [item({ id: 'inbound-psa', name: 'Inbound PSA purchase', costBasis: 80 })]
    )

    assert.equal(board.status, 'ready')
    if (board.status !== 'ready') return
    const prices = Object.fromEntries(board.vaulted.map((card) => [card.id, card.purchasePrice]))
    assert.equal(prices['psa-buy'], 222.5)
    assert.equal(prices.edited, 275)
    assert.equal(prices.cleared, null)
    assert.equal(prices.none, null)
    assert.equal(board.inbound[0]?.purchasePrice, 80)
    assert.equal(board.pending[0]?.purchasePrice, 120)
    assert.equal(board.reportedCost, 222.5 + 275 + 80)
  })

  it('keeps inbound cards separate and folds their purchase prices into reported cost', () => {
    const board = buildPsaSellingBoard(
      [
        item({
          id: 'v1',
          name: 'Vaulted Card',
          certNumber: '111',
          greenValue: 611,
          partnerOffer: 296.34,
          listed: true,
          views24h: 18,
          totalWatchers: 7,
          watchers1d: 2,
          watchers7d: 5
        })
      ],
      [
        item({
          id: 'v1',
          name: 'Vaulted Card',
          certNumber: '111',
          listed: true
        })
      ],
      [],
      {
        v1: { purchasePrice: 40 },
        i1: { purchasePrice: 25 },
        i2: { purchasePrice: 10 }
      },
      NOW,
      null,
      [
        item({ id: 'i1', name: 'Inbound High', certNumber: '222' }),
        item({ id: 'i2', name: 'Inbound Low', certNumber: '333' }),
        // Same id as vaulted — should not duplicate once vaulted.
        item({ id: 'v1', name: 'Already Vaulted', certNumber: '111' })
      ]
    )

    assert.equal(board.status, 'ready')
    if (board.status !== 'ready') return
    assert.equal(board.cardCount, 1)
    assert.equal(board.reportedCost, 75)
    assert.equal(board.vaulted.length, 1)
    assert.equal(board.vaulted[0]?.greenValue, 611)
    assert.equal(board.vaulted[0]?.partnerOffer, 296.34)
    assert.equal(board.vaulted[0]?.views24h, 18)
    assert.equal(board.vaulted[0]?.totalWatchers, 7)
    assert.equal(board.vaulted[0]?.watchers1d, 2)
    assert.equal(board.vaulted[0]?.watchers7d, 5)
    assert.equal(board.vaulted[0]?.likes, 7)
    assert.deepEqual(
      board.inbound.map((card) => [card.id, card.certNumber, card.purchasePrice]),
      [
        ['i1', '222', 25],
        ['i2', '333', 10]
      ]
    )
  })

  it('puts the grading company and grade before titles in every PSA Selling list', () => {
    assert.equal(psaTitleWithGrade('Charizard', { gradingCompany: 'PSA', gradeValue: '10' }), 'PSA 10 Charizard')
    assert.equal(psaTitleWithGrade('Mudkip', { gradingCompany: 'BGS', gradeValue: '8.5' }), 'BGS 8.5 Mudkip')
    assert.equal(psaTitleWithGrade('Pikachu', { certIssuer: 6, gradeValue: '10 Gem Mint' }), 'CGC 10 Gem Mint Pikachu')
    assert.equal(psaTitleWithGrade('Ungraded', { gradingCompany: 'VIH', gradeValue: null }), 'VIH Ungraded')
    assert.equal(psaTitleWithGrade('Plain', {}), 'Plain')

    const board = buildPsaSellingBoard(
      [item({ id: 'v1', name: 'Charizard', gradingCompany: 'PSA', gradeValue: '10' })],
      [],
      [
        {
          id: 'p1',
          name: 'Mudkip',
          proceeds: 20,
          status: 'Processing Payout',
          gradingCompany: 'BGS',
          gradeValue: '8.5'
        }
      ],
      {},
      NOW,
      null,
      [item({ id: 'i1', name: 'Lugia', gradingCompany: 'CGC', gradeValue: '8' })]
    )
    assert.equal(board.status, 'ready')
    if (board.status !== 'ready') return
    assert.equal(board.vaulted[0]?.name, 'PSA 10 Charizard')
    assert.equal(board.vaulted[0]?.grader, 'psa')
    assert.equal(board.inbound[0]?.name, 'CGC 8 Lugia')
    assert.equal(board.inbound[0]?.grader, 'cgc')
    assert.equal(board.pending[0]?.name, 'BGS 8.5 Mudkip')
    assert.equal(board.pending[0]?.grader, 'bgs')
  })
})

describe('days listed', () => {
  it('counts days since the PSA listing start and leaves unlisted cards blank', () => {
    const board = buildPsaSellingBoard(
      [
        item({
          id: 'listed',
          name: 'Listed card',
          listed: true,
          listingPrice: 100,
          listedAt: Date.parse('2026-11-22T18:00:00Z')
        }),
        item({
          id: 'unlisted',
          name: 'Unlisted card',
          listed: false,
          listedAt: Date.parse('2026-11-22T18:00:00Z')
        })
      ],
      [
        item({
          id: 'listed',
          name: 'Listed card',
          listed: true,
          listingPrice: 100,
          listedAt: Date.parse('2026-11-22T18:00:00Z')
        })
      ],
      [],
      {},
      NOW
    )
    assert.equal(board.status, 'ready')
    if (board.status !== 'ready') return
    const days = Object.fromEntries(board.vaulted.map((card) => [card.id, card.daysListed]))
    assert.equal(days.listed, 10)
    assert.equal(days.unlisted, null)
  })
})

describe('vaulted card sorting', () => {
  function vaulted(name: string, overrides: Partial<PsaVaultedCard>): PsaVaultedCard {
    return {
      id: name,
      name,
      url: '',
      purchasePrice: null,
      greenValue: null,
      listingPrice: null,
      projectedPayout: null,
      margin: null,
      views24h: null,
      totalWatchers: null,
      watchers1d: null,
      watchers7d: null,
      partnerOffer: null,
      likes: null,
      vaultedDay: null,
      daysVaulted: null,
      daysListed: null,
      listed: true,
      ebayItemId: null,
      certNumber: null,
      grader: null,
      likesUpdatedAt: null,
      listedAt: null,
      ...overrides
    }
  }

  it('keeps listed cards first and sorts them by the selected option', () => {
    const items = [
      vaulted('Unlisted high cost', { listed: false, purchasePrice: 500, totalWatchers: 99, views24h: 99 }),
      vaulted('Cheap recent many watchers', {
        listingPrice: 100,
        listedAt: Date.parse('2026-12-20T12:00:00Z'),
        totalWatchers: 12,
        views24h: 3
      }),
      vaulted('Expensive older', {
        listingPrice: 900,
        listedAt: Date.parse('2026-12-01T12:00:00Z'),
        totalWatchers: 2,
        views24h: 20
      }),
      vaulted('Middle', {
        listingPrice: 400,
        listedAt: Date.parse('2026-12-10T12:00:00Z'),
        totalWatchers: 5,
        views24h: 8
      })
    ]
    const names = (sort: Parameters<typeof sortPsaVaultedCards>[1]) =>
      sortPsaVaultedCards(items, sort).map((item) => item.name)

    assert.deepEqual(names('listing-price'), ['Expensive older', 'Middle', 'Cheap recent many watchers', 'Unlisted high cost'])
    assert.deepEqual(names('time-listed'), ['Cheap recent many watchers', 'Middle', 'Expensive older', 'Unlisted high cost'])
    assert.deepEqual(names('watchers'), ['Cheap recent many watchers', 'Middle', 'Expensive older', 'Unlisted high cost'])
    assert.deepEqual(names('views'), ['Expensive older', 'Middle', 'Cheap recent many watchers', 'Unlisted high cost'])
  })
})
