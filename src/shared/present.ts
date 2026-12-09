import type { YearlyOverview, YearlyTotals } from './aggregate'

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })

export type PresentedMetric = { label: string; value: string }

export type PresentedOverview =
  | {
      status: 'ready'
      year: string
      years: number[]
      profitLabel: string
      profit: string
      metrics: PresentedMetric[]
    }
  | {
      status: 'empty'
      year: string
      years: number[]
      message: string
    }
  | { status: 'error'; message: string; years: number[] }

export function formatUsd(value: number): string {
  return usd.format(value)
}

export function formatCount(value: number): string {
  return new Intl.NumberFormat('en-US', {
    maximumFractionDigits: Number.isInteger(value) ? 0 : 2
  }).format(value)
}

export function formatLastUpdated(at: number, now = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - at) / 1000))
  if (seconds < 5) return 'just now'
  if (seconds < 60) return `${seconds}s ago`
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes}m ago`
  return new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

/** e.g. 11/2/26 11:53PM */
export function formatLikesCheckedAt(at: number): string {
  const date = new Date(at)
  const month = date.getMonth() + 1
  const day = date.getDate()
  const year = String(date.getFullYear()).slice(-2)
  let hours = date.getHours()
  const minutes = String(date.getMinutes()).padStart(2, '0')
  const suffix = hours >= 12 ? 'PM' : 'AM'
  hours = hours % 12
  if (hours === 0) hours = 12
  return `${month}/${day}/${year} ${hours}:${minutes}${suffix}`
}

function readyMetrics(totals: YearlyTotals): PresentedMetric[] {
  return [
    { label: 'Purchase volume', value: formatUsd(totals.bought) },
    { label: 'Sale volume', value: formatUsd(totals.sold) },
    { label: 'Unresolved items', value: formatCount(totals.unresolvedCount) },
    { label: 'Unresolved costs', value: formatUsd(totals.unresolvedCost) }
  ]
}

export function presentYearlyOverview(overview: YearlyOverview): PresentedOverview {
  if (overview.status === 'error') {
    return { status: 'error', message: overview.message, years: overview.years ?? [] }
  }
  if (overview.status === 'empty') {
    return {
      status: 'empty',
      year: overview.year === 'all' ? 'All' : String(overview.year),
      years: overview.years,
      message: overview.year === 'all' ? 'No Overall rows.' : `No Overall rows for ${overview.year}.`
    }
  }

  return {
    status: 'ready',
    year: overview.year === 'all' ? 'All' : String(overview.year),
    years: overview.years,
    profitLabel: 'Profit',
    profit: formatUsd(overview.profit),
    metrics: readyMetrics(overview)
  }
}
