export const COMPS_REFRESH_MS = 6 * 60 * 60 * 1000
export const COMPS_DEMAND_BATCH = 200
export const COMPS_WATCHERS_BATCH = 20

export type CompsListingMetrics = {
  views24h: number | null
  totalWatchers: number | null
  watchers1d: number | null
  watchers7d: number | null
}

export type CompsConnectionState = {
  hasApiKey: boolean
}

function count(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null
  return Math.round(value)
}

function itemId(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (typeof value === 'string') return value.trim()
  return ''
}

function rows(body: unknown): unknown[] {
  if (!body || typeof body !== 'object') return []
  const record = body as Record<string, unknown>
  if (Array.isArray(record.items)) return record.items
  if (itemId(record.item_id)) return [record]
  return []
}

export function emptyCompsMetrics(): CompsListingMetrics {
  return { views24h: null, totalWatchers: null, watchers1d: null, watchers7d: null }
}

/** Demand endpoint: views in the last 24 hours, current watchers, and new watchers in 24 hours. */
export function parseCompsDemand(body: unknown): Map<string, Partial<CompsListingMetrics> & { complete: boolean }> {
  const parsed = new Map<string, Partial<CompsListingMetrics> & { complete: boolean }>()
  for (const row of rows(body)) {
    if (!row || typeof row !== 'object') continue
    const record = row as Record<string, unknown>
    const id = itemId(record.item_id)
    if (!id) continue
    if (record.found === false || record.found === null) continue
    parsed.set(id, {
      views24h: count(record.views_24h),
      totalWatchers: count(record.watchers),
      watchers1d: count(record.watchers_24h),
      complete: record.complete !== false
    })
  }
  return parsed
}

/** Watcher history endpoint: current watchers and new watchers over 1 and 7 days. */
export function parseCompsWatchers(body: unknown): Map<string, Partial<CompsListingMetrics>> {
  const parsed = new Map<string, Partial<CompsListingMetrics>>()
  for (const row of rows(body)) {
    if (!row || typeof row !== 'object') continue
    const record = row as Record<string, unknown>
    const id = itemId(record.item_id)
    if (!id || record.found === false || record.found === null) continue
    parsed.set(id, {
      totalWatchers: count(record.watchers),
      watchers1d: count(record.new_watchers_1d),
      watchers7d: count(record.new_watchers_7d)
    })
  }
  return parsed
}

export function mergeCompsMetrics(
  demand: (Partial<CompsListingMetrics> & { complete?: boolean }) | undefined,
  history: Partial<CompsListingMetrics> | undefined
): CompsListingMetrics {
  return {
    views24h: demand?.views24h ?? null,
    totalWatchers: demand?.totalWatchers ?? history?.totalWatchers ?? null,
    watchers1d: history?.watchers1d ?? demand?.watchers1d ?? null,
    watchers7d: history?.watchers7d ?? null
  }
}

export function chunkIds(ids: readonly string[], size: number): string[][] {
  const chunks: string[][] = []
  for (let index = 0; index < ids.length; index += size) chunks.push(ids.slice(index, index + size))
  return chunks
}

export function isCompsDue(updatedAt: number | null | undefined, now = Date.now()): boolean {
  if (typeof updatedAt !== 'number' || !Number.isFinite(updatedAt) || updatedAt <= 0) return true
  return now - updatedAt >= COMPS_REFRESH_MS
}

export function quotaUsedFromHeaders(headers: { get(name: string): string | null }): number | null {
  const raw = headers.get('x-quota-used')
  if (raw === null || raw.trim() === '') return null
  const value = Number(raw)
  if (!Number.isFinite(value) || value < 0) return null
  return Math.round(value)
}

export function utcMonthKey(now = Date.now()): string {
  const date = new Date(now)
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`
}
