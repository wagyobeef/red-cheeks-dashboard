import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  altCertResearchUrl,
  altCertSearchUrl,
  cardLadderCertUrl,
  cardLadderGrader,
  isAltCertUrl,
  isCardLadderCertUrl,
  normalizeGradeCert,
  parseAltCertAssetId
} from './certPages'

describe('cert pages', () => {
  it('builds Card Ladder and Alt cert URLs', () => {
    assert.equal(normalizeGradeCert(' 116890744 '), '116890744')
    assert.equal(cardLadderGrader('PSA'), 'psa')
    assert.equal(cardLadderGrader('Beckett'), 'bgs')
    assert.equal(cardLadderCertUrl('116890744', 'psa'), 'https://app.cardladder.com/search?cert=116890744&grader=psa')
    assert.equal(altCertSearchUrl('116890744'), 'https://alt.xyz/browse?query=116890744')
    assert.equal(
      altCertResearchUrl('bc515277-f84a-4e91-8fde-343a95e60b1c'),
      'https://alt.xyz/itm/bc515277-f84a-4e91-8fde-343a95e60b1c/research'
    )
    assert.equal(isCardLadderCertUrl('https://app.cardladder.com/search?cert=116890744&grader=psa'), true)
    assert.equal(isAltCertUrl('https://alt.xyz/itm/bc515277-f84a-4e91-8fde-343a95e60b1c/research'), true)
    assert.equal(isAltCertUrl('https://www.alt.xyz/itm/bc515277-f84a-4e91-8fde-343a95e60b1c/research'), true)
    assert.equal(isAltCertUrl('https://alt.xyz/browse?query=116890744'), true)
    assert.equal(isAltCertUrl('https://www.alt.xyz/browse?query=116890744'), true)
  })

  it('reads an Alt asset id from a cert lookup', () => {
    assert.equal(
      parseAltCertAssetId({
        data: { cert: { asset: { id: 'bc515277-f84a-4e91-8fde-343a95e60b1c' } } }
      }),
      'bc515277-f84a-4e91-8fde-343a95e60b1c'
    )
    assert.equal(parseAltCertAssetId({ data: { cert: null } }), null)
  })
})
