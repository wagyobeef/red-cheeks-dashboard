import {
  COMPS_DEMAND_BATCH,
  COMPS_WATCHERS_BATCH,
  chunkIds,
  isCompsDue,
  mergeCompsMetrics,
  parseCompsDemand,
  parseCompsWatchers,
  quotaUsedFromHeaders,
  type CompsListingMetrics
} from '../shared/compsApi'
import {
  readCompsApiKey,
  readCompsListings,
  recordCompsUsage,
  saveCompsListings,
  type CompsCacheEntry
} from './compsStore'
import { logSafe, UserFacingError } from './errors'

const API = 'https://api.compsapi.com'
const FAILURE_RETRY_MS = 15 * 60 * 1000

let running: Promise<void> | null = null
let retryAfter = 0

type CallResult = { ok: boolean; body: unknown; quotaUsed: number | null }

async function callComps(path: string, ids: string[], apiKey: string): Promise<CallResult> {
  const url = new URL(`${API}${path}`)
  url.searchParams.set('ids', ids.join(','))
  const response = await fetch(url, {
    headers: {
      'X-API-Key': apiKey,
      Accept: 'application/json',
      'User-Agent': 'red-cheeks-dashboard'
    },
    signal: AbortSignal.timeout(60_000)
  })
  const quotaUsed = quotaUsedFromHeaders(response.headers)
  const body = await response.json().catch(() => null)
  if (!response.ok) {
    const detail =
      body && typeof body === 'object' && typeof (body as { detail?: unknown }).detail === 'string'
        ? (body as { detail: string }).detail
        : `Comps API request failed (${response.status}).`
    if (response.status === 401 || response.status === 403) {
      throw new UserFacingError('The Comps API key was rejected. Check the saved key.')
    }
    if (response.status === 429) {
      throw new UserFacingError('The Comps API request limit was reached.')
    }
    logSafe(new Error(detail))
    recordCompsUsage(0, quotaUsed)
    return { ok: false, body, quotaUsed }
  }
  recordCompsUsage(1, quotaUsed)
  return { ok: true, body, quotaUsed }
}

export async function checkCompsApiKey(apiKey: string): Promise<void> {
  const response = await fetch(`${API}/v1/usage`, {
    headers: {
      'X-API-Key': apiKey,
      Accept: 'application/json',
      'User-Agent': 'red-cheeks-dashboard'
    },
    signal: AbortSignal.timeout(30_000)
  })
  if (response.status === 401 || response.status === 403) {
    throw new UserFacingError('The Comps API key was rejected. Check the key and try again.')
  }
  if (!response.ok) throw new UserFacingError(`Comps API could not check that key (${response.status}).`)
  recordCompsUsage(0, quotaUsedFromHeaders(response.headers))
}

async function refreshListings(ebayItemIds: string[]): Promise<void> {
  const apiKey = readCompsApiKey()
  if (!apiKey || ebayItemIds.length === 0) return
  const now = Date.now()
  if (now < retryAfter) return
  const cached = readCompsListings()
  const due = [...new Set(ebayItemIds)].filter((id) => /^\d{9,15}$/.test(id) && isCompsDue(cached[id]?.updatedAt, now))
  if (due.length === 0) return

  const demand = new Map<string, ReturnType<typeof parseCompsDemand> extends Map<string, infer V> ? V : never>()
  const history = new Map<string, Partial<CompsListingMetrics>>()
  const demandOk = new Set<string>()
  const historyOk = new Set<string>()
  let failed = false

  try {
    for (const batch of chunkIds(due, COMPS_DEMAND_BATCH)) {
      const result = await callComps('/v1/demand', batch, apiKey)
      if (!result.ok) {
        failed = true
        continue
      }
      const parsed = parseCompsDemand(result.body)
      for (const id of batch) {
        const row = parsed.get(id)
        if (row && !row.complete) continue
        demandOk.add(id)
        if (row) demand.set(id, row)
      }
    }
    for (const batch of chunkIds(due, COMPS_WATCHERS_BATCH)) {
      const result = await callComps('/v1/watchers', batch, apiKey)
      if (!result.ok) {
        failed = true
        continue
      }
      const parsed = parseCompsWatchers(result.body)
      for (const id of batch) {
        historyOk.add(id)
        const row = parsed.get(id)
        if (row) history.set(id, row)
      }
    }
  } catch (error) {
    retryAfter = Date.now() + FAILURE_RETRY_MS
    throw error
  }

  const updatedAt = Date.now()
  const next: Record<string, CompsCacheEntry> = {}
  for (const id of due) {
    if (!demandOk.has(id) || !historyOk.has(id)) {
      failed = true
      continue
    }
    next[id] = {
      ...mergeCompsMetrics(demand.get(id), history.get(id)),
      updatedAt
    }
  }
  if (Object.keys(next).length > 0) saveCompsListings(next, updatedAt)
  if (failed) retryAfter = updatedAt + FAILURE_RETRY_MS
  else compsError = null
}

/** Refresh listed eBay items from Comps API only when their saved data is at least six hours old. */
export function refreshCompsListings(ebayItemIds: string[]): Promise<void> {
  if (running) return running
  running = refreshListings(ebayItemIds)
    .catch((error) => {
      logSafe(error)
      if (error instanceof UserFacingError) compsError = error.message
      else compsError = null
    })
    .finally(() => {
      running = null
    })
  return running
}

let compsError: string | null = null

export function compsRefreshError(): string | null {
  return compsError
}

export function clearCompsRefreshError(): void {
  compsError = null
}
