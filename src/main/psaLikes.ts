import {
  EBAY_LIKES_INTERVAL_MS,
  pickNextLikesTarget,
  type LikesScheduleTarget
} from '../shared/ebayWatchCountApi'
import { ebaySignedIn } from './ebayAuth'
import { EbayWatchCountUnavailableError, fetchEbayWatchCount } from './ebayBrowse'
import { logSafe, UserFacingError } from './errors'
import { readPsaLikes, savePsaLike } from './psaStore'

type ListedTarget = LikesScheduleTarget

let queue: ListedTarget[] = []
/** Failed updates — retried without bumping updatedAt so they stay eligible. */
const retryIds: string[] = []
let timer: NodeJS.Timeout | null = null
let scheduled = false
let running = false
let tickIndex = 0
let onUpdated: (() => void) | null = null
/** Browse omitted watchCount — field gated for this keyset; stop hammering the API. */
let browseWatchCountUnavailable = false

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function enqueueRetry(id: string): void {
  if (!retryIds.includes(id)) retryIds.push(id)
}

function dequeueRetry(id: string): void {
  const index = retryIds.indexOf(id)
  if (index >= 0) retryIds.splice(index, 1)
}

async function fetchAndSave(
  target: ListedTarget,
  options: { throwOnError?: boolean } = {}
): Promise<boolean> {
  if (!ebaySignedIn()) {
    if (options.throwOnError) {
      throw new UserFacingError('Sign in to the eBay API to refresh likes.')
    }
    return false
  }
  if (browseWatchCountUnavailable) {
    if (options.throwOnError) {
      throw new UserFacingError(
        'This eBay keyset does not return watchCount yet. Request Browse Watch Count access via App Growth Check.'
      )
    }
    return false
  }

  try {
    const likes = await fetchEbayWatchCount(target.ebayItemId)
    savePsaLike(target.id, {
      likes,
      ebayItemId: target.ebayItemId,
      updatedAt: Date.now(),
      preserveOnNull: false
    })
    dequeueRetry(target.id)
    onUpdated?.()
    return true
  } catch (error) {
    logSafe(error)
    if (error instanceof EbayWatchCountUnavailableError) {
      browseWatchCountUnavailable = true
      if (options.throwOnError) {
        throw new UserFacingError(
          'This eBay keyset does not return watchCount yet. Request Browse Watch Count access via App Growth Check.'
        )
      }
      return false
    }
    // Transient errors must not bump updatedAt — retry later.
    enqueueRetry(target.id)
    if (options.throwOnError) {
      if (error instanceof UserFacingError) throw error
      throw new UserFacingError('Likes could not be refreshed.')
    }
    return false
  }
}

async function refreshOne(): Promise<boolean> {
  if (!ebaySignedIn() || browseWatchCountUnavailable) return false
  const likes = readPsaLikes()
  const picked = pickNextLikesTarget(queue, likes, retryIds, tickIndex++)
  if (!picked) return false
  return fetchAndSave(picked.target)
}

async function acquireLock(): Promise<void> {
  const deadline = Date.now() + 60_000
  while (running) {
    if (Date.now() > deadline) throw new Error('Likes refresh is already busy.')
    await delay(100)
  }
  running = true
}

async function tick(): Promise<void> {
  if (running) return
  running = true
  try {
    await refreshOne()
  } finally {
    running = false
  }
}

/** Manually refresh likes for one listed vault card via the eBay Browse API. */
export async function refreshPsaLike(id: string): Promise<void> {
  const target = queue.find((item) => item.id === id)
  if (!target?.ebayItemId) throw new UserFacingError('That listing is not available for a likes refresh.')
  await acquireLock()
  try {
    await fetchAndSave(target, { throwOnError: true })
  } finally {
    running = false
  }
}

export function setPsaLikesListener(listener: (() => void) | null): void {
  onUpdated = listener
}

export function syncPsaLikesQueue(listed: Array<{ id: string; ebayItemId: string | null | undefined }>): void {
  queue = listed
    .filter((item) => item.id && item.ebayItemId)
    .map((item) => ({ id: item.id, ebayItemId: item.ebayItemId! }))
  const known = new Set(queue.map((item) => item.id))
  for (let i = retryIds.length - 1; i >= 0; i--) {
    if (!known.has(retryIds[i]!)) retryIds.splice(i, 1)
  }
  const likes = readPsaLikes()
  for (const item of queue) {
    const existing = likes[item.id]
    if (!existing) {
      savePsaLike(item.id, { likes: null, ebayItemId: item.ebayItemId, updatedAt: 0 })
      continue
    }
    if (existing.ebayItemId !== item.ebayItemId) {
      savePsaLike(item.id, { likes: null, ebayItemId: item.ebayItemId, updatedAt: 0 })
      dequeueRetry(item.id)
    }
  }
}

function scheduleNext(): void {
  if (!scheduled) return
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    void tick().finally(() => {
      scheduleNext()
    })
  }, EBAY_LIKES_INTERVAL_MS)
}

export async function startPsaLikesScheduler(): Promise<void> {
  if (scheduled) return
  scheduled = true
  await tick()
  scheduleNext()
}

export function stopPsaLikesScheduler(): void {
  scheduled = false
  if (timer) clearTimeout(timer)
  timer = null
}
