import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  applyGixenEndTimes,
  buildEbayAuctionsBoard,
  buildGixenCreatePayload,
  buildGixenUpdatePayload,
  formatRemainingTime,
  isCompetitiveSnipe,
  isWinningSnipe,
  looksLoggedIntoGixen,
  normalizeGixenStatus,
  parseEbaySnipeUpdate,
  parseEbayTimeLeft,
  parseGetMyeBayBuyingWatchList,
  parseGixenApiEndTimes,
  parseGixenForms,
  parseGixenSnipes,
  parseGixenTimeToEnd,
  parseGixenTitleLine,
  parseScheduledBid
} from './ebayAuctions'

/**
 * Real Gixen desktop layout per snipe:
 * title (by seller) → time / current / status → edit form → delete form → next title…
 */
const SNIPE_LIST_HOME = `
Log Out
<style>tr.d1 td { background-color: #FFFFCC; color: black; } tr.d2 td { background-color: #FF0000; color: black; }</style>
<td colspan=2>2025 POKEMON SIMPLIFIED CHINESE CBB3 C-GEM PACK VOL 3 #07 CUBONE PSA 10 <i>(by <a href="https://www.ebay.com/usr/psa">psa</a> (941351))</i>
<br /><font size="1">S&H: 5.99 USD Bids: 28</font></td>
<a href="https://cgi.ebay.com/ws/eBayISAPI.dll?ViewItem&item=900157783742">900157783742</a>
<td colspan=2>Time to end: 28 m, 56 s</td>
<td>Max bid: 324.00 USD</td><td>Current bid: 350.00 USD</td>
<td>Status (main): </td><td>SCHEDULED</td>
<form action="home_2.php" method="post">
  <input type="hidden" name="edititemid" value="900157783742" />
  <input type="text" name="editmaxbid" value="324.00" />
  <input type="hidden" name="editbidoffset" value="6" />
  <input type="hidden" name="editsnipegroup" value="0" />
  <input type="hidden" name="username" value="grant" />
  <input type="hidden" name="editcomment" value="" />
</form>
<form action="home_2.php" method="post">
  <input type="hidden" name="dbidid" value="db-1" />
  <input type="hidden" name="gixenlinkcontinue" value="1" />
</form>
<td colspan=2>2014 POKEMON JAPANESE XY PHANTOM GATE 1ST EDITION #033 GENGAR EX PSA 10 <i>(by <a href="https://www.ebay.com/usr/psa">psa</a> (941353))</i></td>
<a href="https://www.ebay.com/itm/117563736515">117563736515</a>
<td colspan=2>Time to end: 29 m, 56 s</td>
<td>Max bid: 326.00 USD</td><td>Current bid: 318.40 USD</td>
<td>Status (main): </td><td>SCHEDULED</td>
<form action="home_2.php" method="post">
  <input type="hidden" name="edititemid" value="117563736515" />
  <input type="text" name="editmaxbid" value="326.00" />
  <input type="hidden" name="editbidoffset" value="8" />
  <input type="hidden" name="editsnipegroup" value="1" />
  <input type="hidden" name="username" value="grant" />
</form>
<form action="home_2.php" method="post">
  <input type="hidden" name="dbidid" value="db-2" />
</form>
<form action="home_2.php" method="post" name="addsnipe">
  <input type="text" name="newitemid" value="" />
  <input type="text" name="newmaxbid" value="" />
</form>
`

describe('ebayAuctions', () => {
  it('parses scheduled bid amounts', () => {
    assert.equal(parseScheduledBid('42.5'), 42.5)
    assert.equal(parseScheduledBid('0'), null)
    assert.equal(parseScheduledBid('abc'), null)
  })

  it('normalizes Gixen statuses', () => {
    assert.equal(normalizeGixenStatus('SCHEDULED'), 'active')
    assert.equal(normalizeGixenStatus('SCHEDULED (mirror: SCHEDULED)'), 'active')
    assert.equal(normalizeGixenStatus('WON'), 'won')
    assert.equal(normalizeGixenStatus('OUTBID'), 'lost')
    assert.equal(normalizeGixenStatus('SOMETHING NEW'), 'ended')
  })

  it('treats scheduled bids above current as competitive', () => {
    assert.equal(isCompetitiveSnipe(70, 55), true)
    assert.equal(isCompetitiveSnipe(25.5, 30), false)
    assert.equal(isCompetitiveSnipe(40, null), true)
    assert.equal(isWinningSnipe('unknown', 326, 318.4), true)
    assert.equal(isWinningSnipe('active', 326, 318.4), true)
    assert.equal(isWinningSnipe('active', 324, 350), false)
    assert.equal(isWinningSnipe('ended', 326, 318.4), false)
  })

  it('parses Gixen time-to-end strings', () => {
    assert.deepEqual(parseGixenTimeToEnd('28 m, 56 s'), { seconds: 28 * 60 + 56, label: '28 m, 56 s' })
    assert.deepEqual(parseGixenTimeToEnd('1 d, 2 h, 15 m'), {
      seconds: 86_400 + 2 * 3_600 + 15 * 60,
      label: '1 d, 2 h, 15 m'
    })
    assert.equal(parseGixenTimeToEnd('Ended').seconds, null)
    assert.equal(parseGixenTimeToEnd('NaN s').seconds, null)
    assert.equal(formatRemainingTime(undefined, undefined), '—')
    assert.equal(formatRemainingTime(NaN, 'NaN s'), '—')
  })

  it('reads time-to-end when Gixen splits label and value across tags', () => {
    const html = `
Log Out
2014 POKEMON JAPANESE XY PHANTOM GATE 1ST EDITION #033 GENGAR EX PSA 10 (by <a href="https://www.ebay.com/usr/psa">psa</a> (941353))
<td>Time to end:</td><td>1 h, 12 m, 5 s</td>
<td>Max bid: 326.00 USD</td><td>Current bid: 318.40 USD</td>
<td>Status (main): </td><td>SCHEDULED</td>
<form action="home_2.php" method="post">
  <input type="hidden" name="edititemid" value="117563736515" />
  <input type="text" name="editmaxbid" value="326.00" />
  <input type="hidden" name="editbidoffset" value="8" />
  <input type="hidden" name="editsnipegroup" value="1" />
  <input type="hidden" name="username" value="grant" />
</form>
<form action="home_2.php" method="post">
  <input type="hidden" name="dbidid" value="db-2" />
</form>
`
    const snipes = parseGixenSnipes(html)
    assert.equal(snipes[0]?.remainingSeconds, 1 * 3_600 + 12 * 60 + 5)
    assert.equal(snipes[0]?.remainingLabel, '1 h, 12 m, 5 s')
    assert.equal(snipes[0]?.name, '2014 POKEMON JAPANESE XY PHANTOM GATE 1ST EDITION #033 GENGAR EX PSA 10')
  })

  it('does not attach the next snipe title or delete id to the current row', () => {
    const snipes = parseGixenSnipes(SNIPE_LIST_HOME)
    assert.equal(snipes[0]?.id, '900157783742')
    assert.equal(snipes[0]?.name, '2025 POKEMON SIMPLIFIED CHINESE CBB3 C-GEM PACK VOL 3 #07 CUBONE PSA 10')
    assert.equal(snipes[0]?.dbidid, 'db-1')
    assert.equal(snipes[0]?.remainingLabel, '28 m, 56 s')
    assert.equal(snipes[1]?.id, '117563736515')
    assert.equal(snipes[1]?.name, '2014 POKEMON JAPANESE XY PHANTOM GATE 1ST EDITION #033 GENGAR EX PSA 10')
    assert.equal(snipes[1]?.dbidid, 'db-2')
    assert.equal(snipes[1]?.remainingLabel, '29 m, 56 s')
  })

  it('parses end times from the Gixen listsnipes API', () => {
    const now = 1_700_000_000
    const times = parseGixenApiEndTimes(
      `<br />main|#!#|117563736515|#!#|${now + 125}|#!#|326.00|#!#|SCHEDULED|#!#||#!#|title|#!#|0|#!#|1|#!#|8`,
      now
    )
    assert.equal(times['117563736515']?.seconds, 125)
    const enriched = applyGixenEndTimes(
      [
        {
          id: '117563736515',
          name: 'card',
          seller: 'psa',
          ebayUrl: 'https://www.ebay.com/itm/117563736515',
          currentBid: 1,
          scheduledBid: 2,
          remainingSeconds: null,
          remainingLabel: null,
          winning: true,
          status: 'active',
          offset: '8',
          group: '0',
          username: 'grant',
          dbidid: 'db',
          modifyAction: 'home_2.php',
          deleteAction: 'home_2.php',
          deleteFields: {}
        }
      ],
      times
    )
    assert.equal(enriched[0]?.remainingSeconds, 125)
  })

  it('splits Gixen title lines into name and seller', () => {
    assert.deepEqual(
      parseGixenTitleLine(
        'S&H: 5.99 USD View Shipping Information Bids: 28 Time to end: 28 m, 56 s 2025 POKEMON SIMPLIFIED CHINESE CBB3 C-GEM PACK VOL 3 #07 CUBONE PSA 10 (by psa (941351))'
      ),
      {
        name: '2025 POKEMON SIMPLIFIED CHINESE CBB3 C-GEM PACK VOL 3 #07 CUBONE PSA 10',
        seller: 'psa'
      }
    )
    assert.equal(parseGixenTitleLine('900157783742', '900157783742'), null)
  })

  it('parses forms and snipes from My Snipes HTML', () => {
    const forms = parseGixenForms(SNIPE_LIST_HOME)
    assert.ok(forms.some((form) => form.fields.edititemid === '900157783742'))
    assert.ok(looksLoggedIntoGixen(SNIPE_LIST_HOME))

    const snipes = parseGixenSnipes(SNIPE_LIST_HOME)
    assert.equal(snipes.length, 2)
    assert.equal(snipes[0]?.id, '900157783742')
    assert.equal(snipes[0]?.name, '2025 POKEMON SIMPLIFIED CHINESE CBB3 C-GEM PACK VOL 3 #07 CUBONE PSA 10')
    assert.equal(snipes[0]?.seller, 'psa')
    assert.equal(snipes[0]?.scheduledBid, 324)
    assert.equal(snipes[0]?.currentBid, 350)
    assert.equal(snipes[0]?.winning, false)
    assert.equal(snipes[0]?.remainingSeconds, 28 * 60 + 56)
    assert.equal(snipes[0]?.remainingLabel, '28 m, 56 s')
    assert.equal(snipes[0]?.dbidid, 'db-1')
    assert.equal(snipes[1]?.name, '2014 POKEMON JAPANESE XY PHANTOM GATE 1ST EDITION #033 GENGAR EX PSA 10')
    assert.equal(snipes[1]?.seller, 'psa')
    assert.equal(snipes[1]?.winning, true)
    assert.equal(snipes[1]?.remainingSeconds, 29 * 60 + 56)
    assert.equal(snipes[1]?.dbidid, 'db-2')
  })

  it('builds overview totals from competitive snipes', () => {
    const board = buildEbayAuctionsBoard(parseGixenSnipes(SNIPE_LIST_HOME))
    assert.equal(board.status, 'ready')
    if (board.status !== 'ready') return
    assert.equal(board.winningCount, 1)
    assert.equal(board.winningTotal, 326)
    assert.equal(board.snipes[0]?.id, '900157783742')
    assert.equal(board.snipes[1]?.id, '117563736515')
    assert.deepEqual(board.watchlist, [])
  })

  it('keeps watchlist items that are not already sniped', () => {
    const snipes = parseGixenSnipes(SNIPE_LIST_HOME)
    const board = buildEbayAuctionsBoard(snipes, [
      {
        id: '117563736515',
        name: 'already sniped',
        seller: 'psa',
        ebayUrl: 'https://www.ebay.com/itm/117563736515',
        currentBid: 100,
        remainingSeconds: 10,
        remainingLabel: '10 s',
        endsAt: null,
        listingType: 'Chinese',
        certNumber: null
      },
      {
        id: '555555555555',
        name: 'watch only',
        seller: 'psa',
        ebayUrl: 'https://www.ebay.com/itm/555555555555',
        currentBid: 50,
        remainingSeconds: 20,
        remainingLabel: '20 s',
        endsAt: null,
        listingType: 'Chinese',
        certNumber: '12345678'
      }
    ])
    assert.equal(board.status, 'ready')
    if (board.status !== 'ready') return
    assert.equal(board.watchlist.length, 1)
    assert.equal(board.watchlist[0]?.id, '555555555555')
    assert.equal(board.watchlist[0]?.certNumber, '12345678')
  })

  it('parses Trading GetMyeBayBuying watchlist XML', () => {
    assert.deepEqual(parseEbayTimeLeft('P0DT1H2M3S'), {
      seconds: 1 * 3_600 + 2 * 60 + 3,
      label: '1 h, 2 m, 3 s'
    })
    const items = parseGetMyeBayBuyingWatchList(`
      <Ack>Success</Ack>
      <WatchList>
        <ItemArray>
          <Item>
            <ItemID>111111111111</ItemID>
            <Title>Auction Card</Title>
            <ListingType>Chinese</ListingType>
            <TimeLeft>P0DT0H5M0S</TimeLeft>
            <Seller><UserID>psa</UserID></Seller>
            <SellingStatus><CurrentPrice currencyID="USD">12.50</CurrentPrice></SellingStatus>
            <ListingDetails><EndTime>2030-01-01T00:00:00.000Z</EndTime></ListingDetails>
          </Item>
          <Item>
            <ItemID>222222222222</ItemID>
            <Title>Buy It Now Only</Title>
            <ListingType>FixedPriceItem</ListingType>
            <TimeLeft>P1DT0H0M0S</TimeLeft>
          </Item>
        </ItemArray>
      </WatchList>
    `)
    assert.equal(items.length, 1)
    assert.equal(items[0]?.id, '111111111111')
    assert.equal(items[0]?.name, 'Auction Card')
    assert.equal(items[0]?.seller, 'psa')
    assert.equal(items[0]?.currentBid, 12.5)
    assert.equal(items[0]?.remainingSeconds, 5 * 60)
  })

  it('drops ended auctions from the watchlist', () => {
    const items = parseGetMyeBayBuyingWatchList(
      `
      <Ack>Success</Ack>
      <WatchList>
        <Item>
          <ItemID>111111111111</ItemID>
          <Title>Still live</Title>
          <ListingType>Auction</ListingType>
          <TimeLeft>PT12M0S</TimeLeft>
          <ListingDetails><EndTime>2030-01-01T00:00:00.000Z</EndTime></ListingDetails>
        </Item>
        <Item>
          <ItemID>333333333333</ItemID>
          <Title>Already ended</Title>
          <ListingType>Auction</ListingType>
          <TimeLeft>PT0S</TimeLeft>
          <ListingDetails><EndTime>2020-01-01T00:00:00.000Z</EndTime></ListingDetails>
        </Item>
      </WatchList>
    `,
      Date.parse('2026-12-18T00:00:00.000Z')
    )
    assert.equal(items.length, 1)
    assert.equal(items[0]?.id, '111111111111')
  })

  it('builds the Gixen modify payload', () => {
    const snipe = parseGixenSnipes(SNIPE_LIST_HOME)[0]!
    assert.deepEqual(buildGixenUpdatePayload(snipe, 330), {
      newitemid: '900157783742',
      newmaxbid: '330.00',
      newbidoffset: '6',
      newbidoffsetmirror: '6',
      newsnipegroup: '0',
      username: 'grant',
      dbidid: 'db-1',
      ismodified: '1'
    })
    assert.deepEqual(buildGixenCreatePayload({ id: '555555555555', scheduledBid: 40, username: 'grant' }), {
      newitemid: '555555555555',
      newmaxbid: '40.00',
      newsnipegroup: '0',
      newbidoffset: '6',
      newbidoffsetmirror: '6',
      username: 'grant'
    })
  })

  it('validates update payloads', () => {
    assert.deepEqual(parseEbaySnipeUpdate({ id: '900157783742', scheduledBid: '88.25' }), {
      id: '900157783742',
      scheduledBid: 88.25
    })
    assert.throws(() => parseEbaySnipeUpdate({ id: 'bad', scheduledBid: 1 }))
  })
})
