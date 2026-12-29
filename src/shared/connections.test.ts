import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { CONNECTION_IDS, CONNECTION_LABELS, isConnectionId } from './connections'

describe('connections', () => {
  it('names every connection used by the dashboard', () => {
    assert.deepEqual(
      CONNECTION_IDS.map((id) => CONNECTION_LABELS[id]),
      ['Cardladder', 'Fanatics', 'Alt', 'PSA Vault', 'eBay API', 'Comps API', 'Gixen', 'Google Sheets API']
    )
    assert.equal(isConnectionId('comps'), true)
    assert.equal(isConnectionId('tools'), false)
  })
})
