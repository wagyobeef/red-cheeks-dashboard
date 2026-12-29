export const CONNECTION_IDS = [
  'cardladder',
  'fanatics',
  'alt',
  'psa',
  'ebay',
  'comps',
  'gixen',
  'google'
] as const

export type ConnectionId = (typeof CONNECTION_IDS)[number]

export const CONNECTION_LABELS: Record<ConnectionId, string> = {
  cardladder: 'Cardladder',
  fanatics: 'Fanatics',
  alt: 'Alt',
  psa: 'PSA Vault',
  ebay: 'eBay API',
  comps: 'Comps API',
  gixen: 'Gixen',
  google: 'Google Sheets API'
}

export function isConnectionId(value: string): value is ConnectionId {
  return (CONNECTION_IDS as readonly string[]).includes(value)
}
