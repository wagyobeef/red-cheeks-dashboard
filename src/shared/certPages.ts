const CERT_RE = /^[A-Za-z0-9-]{4,30}$/
const ALT_ASSET_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function normalizeGradeCert(raw: string | null | undefined): string | null {
  if (raw == null) return null
  const text = String(raw).replace(/\s+/g, '').trim()
  if (!CERT_RE.test(text)) return null
  return text
}

export function cardLadderGrader(raw: string | null | undefined): string | null {
  const name = raw?.trim().toUpperCase() ?? ''
  if (!name) return null
  if (name === 'BECKETT' || name === 'BGS' || name === 'BVG' || name === 'BCCG') return 'bgs'
  if (name === 'PSA' || name === 'CGC' || name === 'SGC' || name === 'CSG') return name.toLowerCase()
  return name.toLowerCase().replace(/[^a-z0-9]/g, '') || null
}

export function cardLadderCertUrl(cert: string, grader: string | null): string {
  const url = new URL('https://app.cardladder.com/search')
  url.searchParams.set('cert', cert)
  if (grader) url.searchParams.set('grader', grader)
  return url.toString()
}

export function isCardLadderCertUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return (
      url.protocol === 'https:' &&
      url.hostname === 'app.cardladder.com' &&
      url.pathname === '/search' &&
      Boolean(normalizeGradeCert(url.searchParams.get('cert')))
    )
  } catch {
    return false
  }
}

export function altCertSearchUrl(cert: string): string {
  return `https://alt.xyz/browse?query=${encodeURIComponent(cert)}`
}

export function altGradeParam(gradingCompany: string | null | undefined, gradeNumber: string | null | undefined): string | null {
  const company = gradingCompany?.trim().toUpperCase() ?? ''
  const grade = gradeNumber?.trim() ?? ''
  if (!company || !grade) return null
  const normalized = /^\d+$/.test(grade) ? `${grade}.0` : grade
  return `${company}-${normalized}`
}

export function altCertResearchUrl(
  assetId: string,
  grade: { gradingCompany?: string | null; gradeNumber?: string | null } | null = null
): string {
  const url = new URL(`https://alt.xyz/itm/${encodeURIComponent(assetId)}/research`)
  const param = altGradeParam(grade?.gradingCompany, grade?.gradeNumber)
  if (param) url.searchParams.set('grade', param)
  return url.toString()
}

export function isAltCertUrl(value: string): boolean {
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || (url.hostname !== 'www.alt.xyz' && url.hostname !== 'alt.xyz')) return false
    if (url.pathname === '/browse') return Boolean(normalizeGradeCert(url.searchParams.get('query')))
    const match = url.pathname.match(/^\/itm\/([^/]+)\/research$/)
    return Boolean(match && ALT_ASSET_RE.test(match[1] ?? ''))
  } catch {
    return false
  }
}

export type AltCertLookup = {
  assetId: string
  gradingCompany: string | null
  gradeNumber: string | null
}

export function parseAltCertAssetId(payload: unknown): string | null {
  return parseAltCert(payload)?.assetId ?? null
}

export function parseAltCert(payload: unknown): AltCertLookup | null {
  if (typeof payload !== 'object' || payload === null) return null
  const data = (payload as { data?: unknown }).data
  if (typeof data !== 'object' || data === null) return null
  const cert = (data as { cert?: unknown }).cert
  if (typeof cert !== 'object' || cert === null) return null
  const record = cert as { asset?: unknown; gradingCompany?: unknown; gradeNumber?: unknown }
  const asset = record.asset
  if (typeof asset !== 'object' || asset === null) return null
  const id = (asset as { id?: unknown }).id
  if (typeof id !== 'string' || !ALT_ASSET_RE.test(id)) return null
  return {
    assetId: id,
    gradingCompany: typeof record.gradingCompany === 'string' ? record.gradingCompany : null,
    gradeNumber: typeof record.gradeNumber === 'string' || typeof record.gradeNumber === 'number' ? String(record.gradeNumber) : null
  }
}
