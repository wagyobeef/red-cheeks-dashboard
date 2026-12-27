import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  applyCachedCerts,
  buildGetItemCertRequest,
  chunkItemIds,
  isEbayCallLimitError,
  parseGetItemCert,
  uncachedCertIds
} from './ebayCert'

describe('ebayCert', () => {
  it('reads the certification number from condition descriptor 27503', () => {
    const xml = `
      <GetItemResponse>
        <Ack>Success</Ack>
        <Item>
          <ConditionDescriptors>
            <ConditionDescriptor>
              <Name>27501</Name>
              <Value>275010</Value>
            </ConditionDescriptor>
            <ConditionDescriptor>
              <Name>27502</Name>
              <Value>275020</Value>
            </ConditionDescriptor>
            <ConditionDescriptor>
              <Name>27503</Name>
              <AdditionalInfo>12345678</AdditionalInfo>
            </ConditionDescriptor>
          </ConditionDescriptors>
        </Item>
      </GetItemResponse>
    `
    assert.equal(parseGetItemCert(xml), '12345678')
  })

  it('falls back to a certification item specific', () => {
    const xml = `
      <GetItemResponse>
        <Ack>Success</Ack>
        <Item>
          <ItemSpecifics>
            <NameValueList>
              <Name>Certification Number</Name>
              <Value>87654321</Value>
            </NameValueList>
          </ItemSpecifics>
        </Item>
      </GetItemResponse>
    `
    assert.equal(parseGetItemCert(xml), '87654321')
  })

  it('returns null when a successful lookup has no cert', () => {
    const xml = '<GetItemResponse><Ack>Success</Ack><Item><ItemID>111111111111</ItemID></Item></GetItemResponse>'
    assert.equal(parseGetItemCert(xml), null)
  })

  it('throws when GetItem fails', () => {
    const xml =
      '<GetItemResponse><Ack>Failure</Ack><Errors><LongMessage>Invalid item</LongMessage></Errors></GetItemResponse>'
    assert.throws(() => parseGetItemCert(xml), /Invalid item/)
  })

  it('builds a GetItem cert request', () => {
    const request = buildGetItemCertRequest('111111111111')
    assert.match(request, /<ItemID>111111111111<\/ItemID>/)
    assert.match(request, /<IncludeItemSpecifics>true<\/IncludeItemSpecifics>/)
  })

  it('batches uncached ids and reuses cached certs', () => {
    assert.deepEqual(chunkItemIds(['1', '2', '3', '4', '5', '6'], 5), [
      ['1', '2', '3', '4', '5'],
      ['6']
    ])
    assert.deepEqual(uncachedCertIds(['111111111111', '222222222222', '111111111111'], { '111111111111': '123' }), [
      '222222222222'
    ])
    assert.deepEqual(
      applyCachedCerts(
        [
          { id: '111111111111', certNumber: null },
          { id: '222222222222', certNumber: null }
        ],
        { '111111111111': '12345678', '222222222222': null }
      ).map((item) => item.certNumber),
      ['12345678', null]
    )
  })

  it('detects eBay call-limit errors', () => {
    assert.equal(isEbayCallLimitError(new Error('Your application has exceeded usage limit on this call')), true)
    assert.equal(isEbayCallLimitError(new Error('Invalid item')), false)
  })
})
