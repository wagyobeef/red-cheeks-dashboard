import { PLATFORM_OPTIONS, type MonthlyOverview, type PlatformOption } from '../../shared/aggregate'
import type { ConnectionState } from '../../shared/connection'
import type { InventoryOverview } from '../../shared/inventory'
import { parseInventoryAmount } from '../../shared/inventory'
import { MONTH_LABELS } from '../../shared/month'
import { formatUsd, presentYearlyOverview, type PresentedOverview } from '../../shared/present'
import { altPanel, bindAlt, loadAlt } from './altView'
import { bindFanatics, fanaticsPanel, loadFanatics } from './fanaticsView'
import { altSellingPanel, bindAltSelling, loadAltSelling } from './altSellingView'
import { bindSelling, loadSelling, sellingPanel } from './sellingView'
import { bindPsaSelling, loadPsaSelling, psaSellingPanel } from './psaSellingView'
import { bindEbayAuctions, ebayAuctionsPanel, loadEbayAuctions } from './ebayAuctionsView'
import { bindTools, toolsPanel } from './toolsView'
import {
  bindConnections,
  connectionsButton,
  connectionsModal,
  disconnectedPanel,
  integrationRow,
  refreshConnections
} from './connectionsView'
import './styles.css'

type Tab = 'home' | 'fanatics' | 'alt' | 'selling' | 'alt-selling' | 'ebay-auctions' | 'psa-selling' | 'tools'

type MonthlyMetric = 'profit' | 'purchase' | 'sale'

type Busy = 'refresh' | null

const appRoot = document.querySelector('#app')
if (!appRoot) throw new Error('Missing app root')

let connection: ConnectionState = {
  clientId: '',
  hasClientSecret: false,
  spreadsheetId: '',
  signedIn: false
}
let mode: 'setup' | 'overview' = 'setup'
let tab: Tab = 'home'
let banner: { text: string; tone: 'info' | 'error' } | null = null
let busy: Busy = null
let overview: PresentedOverview | null = null
let monthly: MonthlyOverview | null = null
let inventory: InventoryOverview | null = null
let sheetYears: number[] = []
let selectedYear: number | 'all' | null = null
let monthlyYear: number | null = null
let selectedMetric: MonthlyMetric = 'profit'
let selectedPlatform: PlatformOption = 'All'
let overviewRequest = 0
let inventoryRequest = 0

const MONTHLY_METRICS: { id: MonthlyMetric; label: string }[] = [
  { id: 'profit', label: 'Profit' },
  { id: 'purchase', label: 'Purchase Volume' },
  { id: 'sale', label: 'Sale Volume' }
]
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}


function refreshButton(onClick: () => void): HTMLButtonElement {
  const node = el('button', 'icon-button')
  node.type = 'button'
  node.setAttribute('aria-label', 'Refresh')
  node.title = 'Refresh'
  node.disabled = busy !== null
  node.append(refreshIcon())
  node.addEventListener('click', onClick)
  return node
}

function refreshIcon(): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  for (const path of ['M21 12a9 9 0 1 1-2.64-6.36', 'M21 3v6h-6']) {
    const shape = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    shape.setAttribute('d', path)
    svg.append(shape)
  }
  return svg
}

function render(): void {
  if (!appRoot) return
  appRoot.replaceChildren()

  const shell = el('div', 'shell')
  const sidebar = el('aside', 'sidebar')
  sidebar.append(el('h1', 'brand', 'Red Cheeks'))
  const nav = el('nav')
  nav.append(
    navButton('Home', 'home'),
    navButton('Fanatics Auctions', 'fanatics'),
    navButton('Fanatics Selling', 'selling'),
    navButton('Alt Auctions', 'alt'),
    navButton('Alt Selling', 'alt-selling'),
    navButton('eBay Auctions', 'ebay-auctions'),
    navButton('PSA Selling', 'psa-selling'),
    navButton('Tools', 'tools')
  )
  sidebar.append(nav, connectionsButton())

  const content = el('main', 'content')
  const panel =
    tab === 'fanatics'
      ? fanaticsPanel()
      : tab === 'alt'
        ? altPanel()
        : tab === 'selling'
          ? sellingPanel()
          : tab === 'alt-selling'
            ? altSellingPanel()
            : tab === 'ebay-auctions'
              ? ebayAuctionsPanel()
              : tab === 'psa-selling'
                ? psaSellingPanel()
                : tab === 'tools'
                  ? toolsPanel()
                  : homePanel()
  content.append(panel)
  shell.append(sidebar, content)
  appRoot.append(shell)
  const modal = connectionsModal()
  if (modal) appRoot.append(modal)
  document.documentElement.dataset.ready = 'true'
}

function homePanel(): HTMLElement {
  if (!connection.signedIn || !connection.spreadsheetId) {
    return disconnectedPanel('Home', banner?.tone === 'error' ? banner.text : null, [
      'google',
      'psa',
      'fanatics',
      'alt'
    ])
  }
  const stack = overviewStack()
  stack.append(integrationRow(['google', 'psa', 'fanatics', 'alt']))
  return stack
}

function navButton(label: string, id: Tab): HTMLButtonElement {
  const node = el('button', tab === id ? 'nav-item is-selected' : 'nav-item', label)
  node.type = 'button'
  node.setAttribute('aria-current', tab === id ? 'page' : 'false')
  node.addEventListener('click', () => {
    if (tab === id) return
    tab = id
    banner = null
    void refreshConnections().then(() => {
      if (id === 'fanatics') void loadFanatics(false)
      else if (id === 'alt') void loadAlt(false)
      else if (id === 'selling') void loadSelling(false)
      else if (id === 'alt-selling') void loadAltSelling(false)
      else if (id === 'ebay-auctions') void loadEbayAuctions(false)
      else if (id === 'psa-selling') void loadPsaSelling(false)
      else {
        render()
        if (id === 'home' && mode === 'overview') void loadInventory()
      }
    })
  })
  return node
}


function yearSwitcher(): HTMLElement {
  const group = el('div', 'segmented year-selector')
  group.setAttribute('role', 'group')
  group.setAttribute('aria-label', 'Year')
  const choices: (number | 'all')[] = [...sheetYears, 'all']
  for (const year of choices) {
    const selected = year === selectedYear
    const node = el('button', selected ? 'segment is-selected' : 'segment', year === 'all' ? 'All' : String(year))
    node.type = 'button'
    node.setAttribute('aria-pressed', selected ? 'true' : 'false')
    node.disabled = busy !== null
    node.addEventListener('click', () => {
      if (busy !== null || year === selectedYear) return
      selectedYear = year
      void loadOverview(false)
    })
    group.append(node)
  }
  return group
}

function overviewStack(): HTMLElement {
  const stack = el('div', 'stack')
  stack.append(yearlyCard(), inventoryCard(), monthlyCard())
  return stack
}

function moneyOrDash(value: number | null): string {
  return value === null ? '—' : formatUsd(value)
}

function inventoryCard(): HTMLElement {
  const card = el('section', 'card')
  card.append(el('h2', undefined, 'Inventory Overview'))

  if (!inventory) {
    card.append(el('p', 'lede', 'Loading inventory…'))
    return card
  }

  const metrics = el('div', 'metrics selling-metrics has-six')
  for (const metric of [
    { label: 'Total', value: moneyOrDash(inventory.total) },
    { label: 'PSA Vault', value: moneyOrDash(inventory.psaVault) },
    { label: 'Fanatics Vault', value: moneyOrDash(inventory.fanaticsVault) },
    { label: 'Fanatics Cash', value: moneyOrDash(inventory.fanaticsCash) },
    { label: 'Alt Vault', value: moneyOrDash(inventory.altVault) }
  ]) {
    const block = el('div', 'metric')
    block.append(el('p', 'metric-label', metric.label), el('p', 'metric-value', metric.value))
    metrics.append(block)
  }

  const physical = el('div', 'metric')
  physical.append(el('p', 'metric-label', 'Physical'))
  const input = el('input', 'inventory-physical')
  input.type = 'text'
  input.inputMode = 'decimal'
  input.placeholder = '—'
  input.value = inventory.physical === null ? '' : String(inventory.physical)
  input.autocomplete = 'off'
  input.disabled = busy !== null
  input.addEventListener('change', () => {
    void savePhysicalInventory(input.value)
  })
  physical.append(input)
  metrics.append(physical)

  card.append(metrics)
  card.append(
    el(
      'p',
      'note',
      'Auto values refresh at most every 12 hours, or when you open that platform’s selling tab. Physical is edited here.'
    )
  )
  return card
}

function chevronIcon(direction: 'left' | 'right'): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  const shape = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  shape.setAttribute('d', direction === 'left' ? 'M15 18 9 12l6-6' : 'M9 18l6-6-6-6')
  svg.append(shape)
  return svg
}

function yearChevron(direction: 'left' | 'right', year: number, limit: number): HTMLButtonElement {
  const previous = direction === 'left'
  const node = el('button', 'icon-button chevron')
  node.type = 'button'
  node.setAttribute('aria-label', previous ? 'Previous year' : 'Next year')
  node.disabled = busy !== null || (previous ? year <= limit : year >= limit)
  node.append(chevronIcon(direction))
  node.addEventListener('click', () => {
    if (node.disabled) return
    monthlyYear = year + (previous ? -1 : 1)
    void loadOverview(false)
  })
  return node
}

function platformSelector(): HTMLSelectElement {
  const select = el('select', 'platform')
  select.setAttribute('aria-label', 'Platform')
  select.disabled = busy !== null
  for (const platform of PLATFORM_OPTIONS) {
    const option = el('option', undefined, platform)
    option.value = platform
    option.selected = platform === selectedPlatform
    select.append(option)
  }
  select.addEventListener('change', () => {
    const value = PLATFORM_OPTIONS.find((platform) => platform === select.value)
    if (!value || value === selectedPlatform) return
    selectedPlatform = value
    render()
  })
  return select
}

function metricSelector(): HTMLElement {
  const group = el('div', 'segmented metric-selector')
  group.setAttribute('role', 'group')
  group.setAttribute('aria-label', 'Metric')
  for (const metric of MONTHLY_METRICS) {
    const selected = metric.id === selectedMetric
    const node = el('button', selected ? 'segment is-selected' : 'segment', metric.label)
    node.type = 'button'
    node.setAttribute('aria-pressed', selected ? 'true' : 'false')
    node.disabled = busy !== null
    node.addEventListener('click', () => {
      if (busy !== null || metric.id === selectedMetric) return
      selectedMetric = metric.id
      render()
    })
    group.append(node)
  }
  return group
}

function formatAxisUsd(value: number): string {
  const abs = Math.abs(value)
  const fractionDigits = Number.isInteger(value) ? 0 : 2
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    notation: abs >= 10000 ? 'compact' : 'standard',
    minimumFractionDigits: abs >= 10000 ? 0 : fractionDigits,
    maximumFractionDigits: abs >= 10000 ? 1 : fractionDigits
  }).format(value)
}

function axisScale(min: number, max: number): { min: number; max: number; ticks: number[] } {
  if (min === 0 && max === 0) return { min: 0, max: 1, ticks: [0, 1] }
  const rough = (max - min) / 4
  const power = 10 ** Math.floor(Math.log10(rough))
  const fraction = rough / power
  const nice = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10
  const step = nice * power
  const niceMin = Math.floor(min / step) * step
  const niceMax = Math.ceil(max / step) * step
  const count = Math.round((niceMax - niceMin) / step)
  const decimals = Math.min(2, Math.max(0, -Math.floor(Math.log10(step))))
  const factor = 10 ** decimals
  const ticks = Array.from({ length: count + 1 }, (_, index) => Math.round((niceMin + step * index) * factor) / factor)
  return { min: niceMin, max: niceMax, ticks }
}

function monthlyChart(values: number[], year: number): HTMLElement {
  const width = 720
  const height = 220
  const padTop = 14
  const padBottom = 28
  const padLeft = 52
  const padRight = 8
  const plotHeight = height - padTop - padBottom
  const plotWidth = width - padLeft - padRight
  const slot = plotWidth / values.length
  const scale = axisScale(Math.min(0, ...values), Math.max(0, ...values))
  const yFor = (value: number) => padTop + ((scale.max - value) / (scale.max - scale.min)) * plotHeight
  const zeroY = yFor(0)

  const canvas = el('div', 'chart-canvas')
  const tip = el('div', 'bar-tip')
  tip.hidden = true
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`)
  svg.setAttribute('role', 'img')
  const metricLabel = MONTHLY_METRICS.find((metric) => metric.id === selectedMetric)?.label ?? 'Metric'
  svg.setAttribute('aria-label', `${metricLabel} by month for ${year}`)

  for (const tick of scale.ticks) {
    const y = yFor(tick)
    const grid = document.createElementNS('http://www.w3.org/2000/svg', 'line')
    grid.setAttribute('class', tick === 0 ? 'chart-axis' : 'chart-grid')
    grid.setAttribute('x1', String(padLeft))
    grid.setAttribute('x2', String(width - padRight))
    grid.setAttribute('y1', String(y))
    grid.setAttribute('y2', String(y))
    svg.append(grid)

    const tickLabel = document.createElementNS('http://www.w3.org/2000/svg', 'text')
    tickLabel.setAttribute('class', 'chart-tick')
    tickLabel.setAttribute('x', String(padLeft - 8))
    tickLabel.setAttribute('y', String(y))
    tickLabel.setAttribute('text-anchor', 'end')
    tickLabel.setAttribute('dominant-baseline', 'middle')
    tickLabel.textContent = formatAxisUsd(tick)
    svg.append(tickLabel)
  }

  values.forEach((value, index) => {
    const center = padLeft + slot * index + slot / 2
    const barWidth = Math.min(28, slot * 0.58)
    const valueY = yFor(value)
    const bar = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
    bar.setAttribute('class', 'chart-bar')
    bar.setAttribute('x', String(center - barWidth / 2))
    bar.setAttribute('y', String(Math.min(valueY, zeroY)))
    bar.setAttribute('width', String(barWidth))
    bar.setAttribute('height', String(Math.max(Math.abs(valueY - zeroY), value === 0 ? 0 : 1)))
    bar.setAttribute('rx', '3')
    svg.append(bar)

    const label = document.createElementNS('http://www.w3.org/2000/svg', 'text')
    label.setAttribute('class', 'chart-label')
    label.setAttribute('x', String(center))
    label.setAttribute('y', String(height - 8))
    label.setAttribute('text-anchor', 'middle')
    label.textContent = MONTH_LABELS[index] ?? ''
    svg.append(label)

    const hit = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
    hit.setAttribute('class', 'chart-hit')
    hit.setAttribute('x', String(padLeft + slot * index))
    hit.setAttribute('y', '0')
    hit.setAttribute('width', String(slot))
    hit.setAttribute('height', String(height - padBottom))
    const formatted = formatUsd(value)
    hit.setAttribute('aria-label', `${MONTH_LABELS[index]} ${year} ${formatted}`)
    hit.addEventListener('mouseenter', () => {
      tip.hidden = false
      tip.textContent = formatted
      const percent = (center / width) * 100
      tip.style.left = `${percent}%`
      tip.style.top = `${(Math.min(valueY, zeroY) / height) * 100}%`
      tip.style.transform =
        percent < 12
          ? 'translate(0, calc(-100% - 6px))'
          : percent > 88
            ? 'translate(-100%, calc(-100% - 6px))'
            : 'translate(-50%, calc(-100% - 6px))'
    })
    hit.addEventListener('mouseleave', () => {
      tip.hidden = true
    })
    svg.append(hit)
  })

  canvas.append(tip, svg)
  return canvas
}

function monthlyCard(): HTMLElement {
  const card = el('section', 'card')
  card.append(el('h2', undefined, 'Monthly Overview'))

  if (busy === 'refresh' || !monthly) {
    if (busy !== 'refresh' && overview?.status === 'error') {
      card.append(el('p', 'note error', overview.message))
    } else {
      card.append(el('p', 'lede', 'Reading the spreadsheet…'))
    }
    return card
  }

  const toolbar = el('div', 'monthly-toolbar')
  toolbar.append(metricSelector(), platformSelector())
  card.append(toolbar)
  const row = el('div', 'chart-row')
  row.append(yearChevron('left', monthly.year, monthly.minYear))
  const plot = el('div', 'chart-plot')
  plot.append(el('p', 'chart-year', String(monthly.year)))
  if (monthly.status === 'error') {
    plot.append(el('p', 'note error', monthly.message))
  } else {
    const series = monthly[selectedMetric]
    plot.append(series.status === 'error' ? el('p', 'note error', series.message) : monthlyChart(series.values[selectedPlatform], monthly.year))
  }
  row.append(plot, yearChevron('right', monthly.year, monthly.maxYear))
  card.append(row)
  return card
}

function yearlyCard(): HTMLElement {
  const card = el('section', 'card')
  const header = el('div', 'card-header')
  header.append(el('h2', undefined, 'Yearly Overview'))
  header.append(
    refreshButton(() => {
      void loadOverview(true)
    })
  )
  card.append(header)
  if (sheetYears.length > 0) card.append(yearSwitcher())

  if (!overview || busy === 'refresh') {
    card.append(el('p', 'lede', 'Reading the spreadsheet…'))
    return card
  }

  if (overview.status === 'error') {
    card.append(el('p', 'note error', overview.message))
    return card
  }

  if (overview.status === 'empty') {
    card.append(el('p', 'lede', overview.message))
    return card
  }

  const profit = el('div', 'profit')
  profit.append(el('p', 'profit-label', overview.profitLabel), el('p', 'profit-value', overview.profit))
  const metrics = el('div', 'metrics')
  for (const metric of overview.metrics) {
    const block = el('div', 'metric')
    block.append(el('p', 'metric-label', metric.label), el('p', 'metric-value', metric.value))
    metrics.append(block)
  }
  card.append(profit, metrics)
  return card
}


async function reloadHomeConnection(): Promise<void> {
  if (!window.redCheeks) return
  connection = await window.redCheeks.getConnection()
  if (connection.signedIn && connection.spreadsheetId) {
    mode = 'overview'
    await loadOverview(true)
    return
  }
  overview = null
  monthly = null
  inventory = null
  sheetYears = []
  selectedYear = null
  monthlyYear = null
  mode = 'setup'
  render()
}

async function loadInventory(options: { renderAfter?: boolean } = {}): Promise<void> {
  if (!window.redCheeks?.getInventoryOverview) return
  const request = ++inventoryRequest
  const result = await window.redCheeks.getInventoryOverview()
  if (request !== inventoryRequest) return
  inventory = result
  if (options.renderAfter !== false) render()
}

async function savePhysicalInventory(raw: string): Promise<void> {
  if (!window.redCheeks?.updatePhysicalInventory) return
  const value = parseInventoryAmount(raw)
  inventory = await window.redCheeks.updatePhysicalInventory({ value })
  render()
}

async function loadOverview(refresh: boolean): Promise<void> {
  if (!window.redCheeks) return
  const request = ++overviewRequest
  if (refresh) {
    busy = 'refresh'
    render()
  }
  const inventoryPromise = loadInventory({ renderAfter: false })
  const result = await window.redCheeks.getYearlyOverview({ year: selectedYear, monthlyYear, refresh })
  await inventoryPromise
  if (request !== overviewRequest) return
  if ('yearly' in result) {
    if (Array.isArray(result.yearly.years)) sheetYears = result.yearly.years
    if (result.yearly.status !== 'error') selectedYear = result.yearly.year
    overview = presentYearlyOverview(result.yearly)
    monthly = result.monthly
    monthlyYear = result.monthly.year
  } else {
    overview = presentYearlyOverview({ status: 'error', message: result.message })
    monthly = null
    monthlyYear = null
  }
  connection = await window.redCheeks.getConnection()
  busy = null
  if (!connection.signedIn) {
    mode = 'setup'
    banner = {
      text: 'yearly' in result ? 'Sign in again to read the spreadsheet.' : result.message,
      tone: 'error'
    }
    overview = null
    monthly = null
    inventory = null
    sheetYears = []
    selectedYear = null
    monthlyYear = null
    selectedMetric = 'profit'
    selectedPlatform = 'All'
  }
  render()
}

async function boot(): Promise<void> {
  if (!window.redCheeks) {
    render()
    return
  }
  connection = await window.redCheeks.getConnection()
  await refreshConnections()
  if (connection.signedIn && connection.spreadsheetId) {
    mode = 'overview'
    render()
    await loadOverview(true)
    return
  }
  mode = 'setup'
  render()
}

async function reloadCurrentTab(): Promise<void> {
  await refreshConnections()
  if (tab === 'fanatics') await loadFanatics(true)
  else if (tab === 'alt') await loadAlt(true)
  else if (tab === 'selling') await loadSelling(true)
  else if (tab === 'alt-selling') await loadAltSelling(true)
  else if (tab === 'ebay-auctions') await loadEbayAuctions(true)
  else if (tab === 'psa-selling') await loadPsaSelling(true)
  else if (tab === 'home') await reloadHomeConnection()
  else render()
}

bindFanatics(render)
bindAlt(render)
bindSelling(render)
bindAltSelling(render)
bindEbayAuctions(render)
bindPsaSelling(render)
bindTools(render)
bindConnections(render, () => {
  void reloadCurrentTab()
})
void boot()
