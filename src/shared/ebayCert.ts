export const EBAY_CERT_BATCH = 5
export const TRADING_CARD_CERT_DESCRIPTOR = '27503'

export type EbayCertCache = Record<string, string | null>

const CERT_NAME_RE = /^(?:cert(?:ification)?(?:\s*(?:number|no\.?|id|#))?|psa\s*cert(?:ification)?(?:\s*(?:number|no\.?|id|#))?)$/i
const PLACEHOLDER_RE = /^(?:n\/?a|none|null|unknown|-|—)$/i

export function chunkItemIds(ids: readonly string[], size = EBAY_CERT_BATCH): string[][] {
  const chunks: string[][] = []
  const batchSize = Math.max(1, Math.floor(size))
  for (let index = 0; index < ids.length; index += batchSize) chunks.push(ids.slice(index, index + batchSize))
  return chunks
}

export function normalizeCertNumber(raw: string | null | undefined): string | null {
  if (raw == null) return null
  const text = decodeXml(String(raw)).replace(/\s+/g, ' ').trim()
  if (!text || PLACEHOLDER_RE.test(text) || text.length > 30) return null
  return text
}

export function uncachedCertIds(ids: readonly string[], cache: EbayCertCache): string[] {
  const seen = new Set<string>()
  const missing: string[] = []
  for (const id of ids) {
    if (!/^\d{9,}$/.test(id) || seen.has(id) || Object.prototype.hasOwnProperty.call(cache, id)) continue
    seen.add(id)
    missing.push(id)
  }
  return missing
}

export function applyCachedCerts<T extends { id: string; certNumber?: string | null }>(
  items: T[],
  cache: EbayCertCache
): T[] {
  return items.map((item) => ({
    ...item,
    certNumber: Object.prototype.hasOwnProperty.call(cache, item.id) ? cache[item.id] ?? null : item.certNumber ?? null
  }))
}

export function buildGetItemCertRequest(itemId: string): string {
  const id = itemId.trim()
  return (
    '<?xml version="1.0" encoding="utf-8"?>' +
    '<GetItemRequest xmlns="urn:ebay:apis:eBLBaseComponents">' +
    '<ErrorLanguage>en_US</ErrorLanguage>' +
    '<WarningLevel>High</WarningLevel>' +
    `<ItemID>${escapeXml(id)}</ItemID>` +
    '<IncludeItemSpecifics>true</IncludeItemSpecifics>' +
    '</GetItemRequest>'
  )
}

/** Read a PSA/CGC/BGS cert from GetItem XML. Successful lookups with no cert return null. */
export function parseGetItemCert(xml: string): string | null {
  const ack = xmlTag(xml, 'Ack')?.toLowerCase()
  if (ack === 'failure' || ack === 'partialfailure') {
    const message = xmlTag(xml, 'LongMessage') || xmlTag(xml, 'ShortMessage') || 'eBay GetItem failed.'
    throw new Error(message)
  }

  const descriptors = xml.match(/<ConditionDescriptor\b[\s\S]*?<\/ConditionDescriptor>/gi) ?? []
  for (const block of descriptors) {
    const name = xmlTag(block, 'Name') ?? ''
    if (name !== TRADING_CARD_CERT_DESCRIPTOR && !CERT_NAME_RE.test(name)) continue
    const cert =
      normalizeCertNumber(xmlTag(block, 'AdditionalInfo')) ?? normalizeCertNumber(xmlTag(block, 'Value'))
    if (cert) return cert
  }

  const specifics = xml.match(/<NameValueList\b[\s\S]*?<\/NameValueList>/gi) ?? []
  for (const block of specifics) {
    const name = xmlTag(block, 'Name') ?? ''
    if (!CERT_NAME_RE.test(name) && !/\bcert(?:ification)?\b/i.test(name)) continue
    const cert = normalizeCertNumber(xmlTag(block, 'Value'))
    if (cert) return cert
  }

  return null
}

export function isEbayCallLimitError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '')
  return /call usage limit|exceeded.*limit|rate.?limit|too many requests|HTTP 429/i.test(message)
}

function xmlTag(block: string, tag: string): string | null {
  const match = block.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i'))
  return match?.[1]?.trim() ?? null
}

function decodeXml(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&apos;/gi, "'")
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}
