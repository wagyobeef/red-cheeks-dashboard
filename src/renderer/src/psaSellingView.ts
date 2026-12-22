import { pushLoadStep, type LoadStep } from '../../shared/fanatics'
import { formatCount, formatLikesCheckedAt, formatUsd } from '../../shared/present'
import type { PsaInboundCard, PsaPendingSale, PsaSellingSnapshot, PsaVaultedCard, PsaVaultedSort } from '../../shared/psaSelling'
import { daysBetween, parsePurchasePrice, psaCardUrl, psaEbayUrl, sortPsaVaultedCards } from '../../shared/psaSelling'

type Banner = { text: string; tone: 'info' | 'error' }
type Busy = 'load' | 'sign-in' | 'sign-out' | 'comps' | null

let requestRender = (): void => {}
let titleTip: HTMLElement | null = null
let snapshot: PsaSellingSnapshot | null = null
let compsKeySaved = false
let busy: Busy = null
let banner: Banner | null = null
let steps: LoadStep[] = []
let progressToken = 0
const VAULTED_SORT_KEY = 'psa-vaulted-sort'
const VAULTED_SORT_OPTIONS: { value: PsaVaultedSort; label: string }[] = [
  { value: 'listing-price', label: 'Listing price' },
  { value: 'time-listed', label: 'Time listed' },
  { value: 'watchers', label: 'Number of watchers' },
  { value: 'views', label: 'Number of views (24h)' }
]

function isVaultedSort(value: string | null): value is PsaVaultedSort {
  return VAULTED_SORT_OPTIONS.some((option) => option.value === value)
}

function loadVaultedSort(): PsaVaultedSort {
  try {
    const stored = localStorage.getItem(VAULTED_SORT_KEY)
    return isVaultedSort(stored) ? stored : 'listing-price'
  } catch {
    return 'listing-price'
  }
}

let vaultedSort: PsaVaultedSort = loadVaultedSort()

function saveVaultedSort(sort: PsaVaultedSort): void {
  vaultedSort = sort
  try {
    localStorage.setItem(VAULTED_SORT_KEY, sort)
  } catch {
    // Keep the choice for this session if storage is unavailable.
  }
}
let statusClock: ReturnType<typeof setInterval> | null = null
export function bindPsaSelling(render: () => void): void {
  requestRender = render
  if (window.redCheeks?.onPsaSellingUpdated) {
    window.redCheeks.onPsaSellingUpdated((next) => {
      if (busy) return
      snapshot = next
      requestRender()
    })
  }
  if (!statusClock) {
    statusClock = setInterval(() => {
      if (busy || snapshot?.status !== 'ready') return
      if (!document.querySelector('.sell-psa-vaulted') && !document.querySelector('.sell-psa-inbound')) return
      requestRender()
    }, 15_000)
  }
}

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

function shoppingBagIcon(): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  const bag = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  bag.setAttribute(
    'd',
    'M6 8h12l1 12H5L6 8zm3 0V6a3 3 0 0 1 6 0v2'
  )
  bag.setAttribute('fill', 'none')
  bag.setAttribute('stroke', 'currentColor')
  bag.setAttribute('stroke-width', '1.8')
  bag.setAttribute('stroke-linecap', 'round')
  bag.setAttribute('stroke-linejoin', 'round')
  svg.append(bag)
  return svg
}

function showTitleTip(anchor: HTMLElement, text: string): void {
  if (!titleTip) {
    titleTip = el('div', 'bid-tooltip')
    titleTip.setAttribute('role', 'tooltip')
    document.body.append(titleTip)
  }
  titleTip.textContent = text
  titleTip.hidden = false
  const rect = anchor.getBoundingClientRect()
  titleTip.style.left = `${Math.max(8, rect.left)}px`
  titleTip.style.top = `${rect.bottom + 6}px`
  const box = titleTip.getBoundingClientRect()
  if (box.right > window.innerWidth - 8) titleTip.style.left = `${Math.max(8, window.innerWidth - box.width - 8)}px`
  if (box.bottom > window.innerHeight - 8) titleTip.style.top = `${Math.max(8, rect.top - box.height - 6)}px`
}

function hideTitleTip(): void {
  if (titleTip) titleTip.hidden = true
}

function money(value: number | null | undefined): string {
  return value == null ? '—' : formatUsd(value)
}

function days(value: number | null): string {
  return value === null ? '—' : formatCount(value)
}

function cardsLabel(count: number): string {
  return `${formatCount(count)} ${count === 1 ? 'card' : 'cards'}`
}

export function psaSellingPanel(): HTMLElement {
  hideTitleTip()
  const stack = el('div', 'stack')
  if (busy === 'load' || busy === 'sign-out') {
    stack.append(loadingCard())
    return stack
  }
  if (!snapshot) {
    stack.append(loadingCard())
    return stack
  }
  if (snapshot.status === 'signed-out' || snapshot.status === 'error') {
    stack.append(signInCard(snapshot.status === 'error' ? snapshot.message : null))
    return stack
  }

  stack.append(overviewCard())
  if (snapshot.status === 'ready') {
    if (snapshot.vaulted.length > 0) stack.append(vaultedCard(snapshot.vaulted))
    if (snapshot.inbound.length > 0) stack.append(inboundCard(snapshot.inbound))
    if (snapshot.pending.length > 0) stack.append(pendingSalesCard(snapshot.pending))
    if (banner) stack.append(el('p', banner.tone === 'error' ? 'note error' : 'note', banner.text))
  }
  return stack
}

function loadingCard(): HTMLElement {
  const card = el('section', 'card')
  card.append(el('h2', undefined, 'PSA Selling'))
  if (shownSteps().length > 0) card.append(stepList())
  return card
}

function shownSteps(): LoadStep[] {
  if (steps.length > 0) return steps
  if (busy === 'sign-out') return [{ id: 'sign-out', label: 'Signing out of PSA Vault' }]
  if (busy === 'sign-in') return [{ id: 'open', label: 'Opening PSA Vault' }]
  if (busy === 'load') return [{ id: 'load', label: 'Loading your vault' }]
  return []
}

function stepList(): HTMLElement {
  const list = el('ol', 'load-steps')
  list.setAttribute('aria-live', 'polite')
  const visible = shownSteps()
  visible.forEach((step, index) => {
    const current = index === visible.length - 1
    const item = el('li', current ? 'is-current' : 'is-done', step.label)
    if (current) item.setAttribute('aria-current', 'step')
    list.append(item)
  })
  return list
}

function watchProgress(token: number, source: 'sign-in' | 'selling'): () => void {
  if (!window.redCheeks) return () => {}
  const listen = source === 'sign-in' ? window.redCheeks.onPsaProgress : window.redCheeks.onPsaSellingProgress
  return listen((step) => {
    if (token !== progressToken) return
    steps = pushLoadStep(steps, step)
    requestRender()
  })
}

function signInCard(error: string | null): HTMLElement {
  const card = el('section', 'card')
  card.append(el('h2', undefined, 'PSA Selling'))
  card.append(
    el(
      'p',
      'lede',
      'Sign in to PSA Vault to see your vaulted cards. Finish two-factor authentication so the session can be saved on this Mac.'
    )
  )
  const signIn = el('button', 'primary', 'Sign in to PSA Vault')
  signIn.type = 'button'
  signIn.disabled = busy !== null
  signIn.addEventListener('click', () => {
    void signInToPsa()
  })
  card.append(signIn)
  if (busy === 'sign-in') card.append(stepList())
  if (error) card.append(el('p', 'note error', error))
  if (banner) card.append(el('p', banner.tone === 'error' ? 'note error' : 'note', banner.text))
  return card
}

function overviewCard(): HTMLElement {
  const card = el('section', 'card')
  const header = el('div', 'card-header')
  header.append(el('h2', undefined, 'PSA Selling'))
  const refresh = el('button', 'icon-button')
  refresh.type = 'button'
  refresh.setAttribute('aria-label', 'Refresh')
  refresh.title = 'Refresh'
  refresh.disabled = busy !== null
  refresh.append(refreshIcon())
  refresh.addEventListener('click', () => {
    void loadPsaSelling(true)
  })
  header.append(refresh)
  card.append(header)

  if (!snapshot || snapshot.status === 'empty') {
    card.append(el('p', 'lede', snapshot?.status === 'empty' ? snapshot.message : 'No cards in your PSA vault.'))
    card.append(compsApiCard())
    card.append(signOutButton())
    return card
  }
  if (snapshot.status !== 'ready') return card

  const metrics = el('div', 'metrics selling-metrics')
  for (const metric of [
    { label: 'Reported cost', value: formatUsd(snapshot.reportedCost) },
    { label: 'Cards', value: formatCount(snapshot.cardCount) },
    { label: 'Pending sales', value: formatUsd(snapshot.pendingSalesTotal) }
  ]) {
    const block = el('div', 'metric')
    block.append(el('p', 'metric-label', metric.label), el('p', 'metric-value', metric.value))
    metrics.append(block)
  }
  card.append(metrics)
  card.append(
    el('p', 'note', 'Reported cost sums self-entered purchase prices. Pending sales uses Processing Payout proceeds.')
  )
  card.append(compsApiCard())
  if (snapshot.vaulted.length === 0) {
    card.append(el('p', 'lede', 'Nothing is vaulted right now.'))
  }
  card.append(signOutButton())
  if (banner) card.append(el('p', banner.tone === 'error' ? 'note error' : 'note', banner.text))
  return card
}

function compsApiCard(): HTMLElement {
  const block = el('div', 'comps-api')

  const apiKey = el('input')
  apiKey.id = 'comps-api-key'
  apiKey.type = 'password'
  apiKey.autocomplete = 'off'
  apiKey.placeholder = compsKeySaved ? 'API key saved' : 'Comps API key'
  apiKey.disabled = compsKeySaved

  const label = el('label', 'comps-api-field')
  label.htmlFor = apiKey.id
  label.append(el('span', undefined, 'Comps API Key'), apiKey)

  const row = el('div', 'comps-api-row')
  row.append(label)

  const button = el(
    'button',
    compsKeySaved ? 'secondary' : 'primary',
    compsKeySaved ? 'Remove API Key' : 'Save API Key'
  )
  button.type = 'button'
  button.disabled = busy !== null
  button.addEventListener('click', () => {
    if (compsKeySaved) void removeCompsKey()
    else void saveCompsKey(apiKey.value)
  })
  row.append(button)
  block.append(row)

  if (!compsKeySaved) {
    apiKey.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') void saveCompsKey(apiKey.value)
    })
  }

  if (snapshot?.status === 'ready' && snapshot.compsError) {
    block.append(el('p', 'note error', snapshot.compsError))
  }
  return block
}

async function refreshCompsConnection(): Promise<void> {
  if (!window.redCheeks?.getCompsConnection) {
    compsKeySaved = false
    return
  }
  compsKeySaved = (await window.redCheeks.getCompsConnection()).hasApiKey
}

async function saveCompsKey(apiKey: string): Promise<void> {
  if (!window.redCheeks) return
  busy = 'comps'
  banner = null
  requestRender()
  const result = await window.redCheeks.saveCompsApiKey({ apiKey })
  await refreshCompsConnection()
  if (result.ok && result.snapshot) snapshot = result.snapshot
  busy = null
  banner = result.ok
    ? { text: 'Comps API key saved.', tone: 'info' }
    : { text: result.message, tone: 'error' }
  requestRender()
}

async function removeCompsKey(): Promise<void> {
  if (!window.redCheeks) return
  busy = 'comps'
  banner = null
  requestRender()
  const result = await window.redCheeks.clearCompsApiKey()
  await refreshCompsConnection()
  if (result.ok && result.snapshot) snapshot = result.snapshot
  busy = null
  banner = result.ok
    ? { text: 'Comps API key removed.', tone: 'info' }
    : { text: result.message, tone: 'error' }
  requestRender()
}

function signOutButton(): HTMLButtonElement {
  const button = el('button', 'fanatics-sign-out', 'Sign out of PSA Vault')
  button.type = 'button'
  button.disabled = busy !== null
  button.addEventListener('click', () => {
    void signOut()
  })
  return button
}

function vaultedCard(items: PsaVaultedCard[]): HTMLElement {
  const card = el('section', 'card wide')
  const header = el('div', 'card-header')
  header.append(el('h2', undefined, 'Vaulted cards'))
  const ready = snapshot?.status === 'ready' ? snapshot : null
  const requests = ready ? formatCount(ready.compsRequestsThisMonth) : '0'
  const updatedAt = ready?.compsUpdatedAt ?? null
  const requestLabel = ready?.compsRequestsThisMonth === 1 ? 'request' : 'requests'
  const updatedLabel = updatedAt ? formatLikesCheckedAt(updatedAt) : '—'
  const select = el('select', 'platform listed-sort')
  select.setAttribute('aria-label', 'Sort vaulted cards')
  select.title = 'Sort vaulted cards'
  for (const option of VAULTED_SORT_OPTIONS) {
    const node = el('option', undefined, option.label)
    node.value = option.value
    node.selected = vaultedSort === option.value
    select.append(node)
  }
  select.addEventListener('change', () => {
    saveVaultedSort(isVaultedSort(select.value) ? select.value : 'listing-price')
    requestRender()
  })
  header.append(select)
  card.append(header)
  card.append(
    el(
      'p',
      'note bid-note',
      `${cardsLabel(items.length)} in vault · ${requests} ${requestLabel} this month, last updated ${updatedLabel}`
    )
  )
  const list = el('div', 'bid-list')
  const block = el('section', 'bid-section sell-psa-vaulted')
  const head = el('div', 'bid-row bid-head')
  for (const label of [
    'Item',
    'Cert',
    'Purchase',
    'Green\nvalue',
    'Listing',
    'Projected\npayout',
    'Margin',
    'Views\n(24h)',
    'Total\nWatchers',
    'Watchers\n(1d)',
    'Watchers\n(7d)',
    'PSA Partner\nOffer',
    'Days\nlisted',
    'Days\nvaulted'
  ]) {
    head.append(el('span', undefined, label))
  }
  block.append(head)
  for (const item of sortPsaVaultedCards(items, vaultedSort)) block.append(vaultedRow(item))
  list.append(block)
  card.append(list)
  return card
}

function inboundCard(items: PsaInboundCard[]): HTMLElement {
  const card = el('section', 'card wide')
  const header = el('div', 'card-header')
  header.append(el('h2', undefined, 'Inbound cards'))
  card.append(header)
  card.append(el('p', 'note bid-note', `${cardsLabel(items.length)} inbound · not ready to list`))
  const list = el('div', 'bid-list')
  const block = el('section', 'bid-section sell-psa-inbound')
  const head = el('div', 'bid-row bid-head')
  for (const label of ['Item', 'Cert', 'Purchase']) {
    head.append(el('span', undefined, label))
  }
  block.append(head)
  for (const item of items) block.append(inboundRow(item))
  list.append(block)
  card.append(list)
  return card
}

function inboundRow(item: PsaInboundCard): HTMLElement {
  const row = el('div', 'bid-row')
  const itemCell = el('div', 'bid-item')
  const name = el('button', 'bid-name')
  name.type = 'button'
  name.append(el('span', 'bid-status is-watching', 'Inbound'))
  const title = el('span', 'bid-title', item.name)
  title.addEventListener('mouseenter', () => showTitleTip(title, item.name))
  title.addEventListener('mouseleave', hideTitleTip)
  name.append(title)
  name.addEventListener('click', () => {
    void openListing(psaCardUrl(item.id))
  })
  itemCell.append(name)

  const cert = el('div', 'bid-money')
  cert.append(el('span', 'bid-figure bid-cert', item.certNumber ?? '—'))

  const purchase = el('label', 'bid-market')
  const input = el('input')
  input.type = 'text'
  input.inputMode = 'decimal'
  input.placeholder = 'Cost'
  input.value = item.purchasePrice === null ? '' : String(item.purchasePrice)
  input.autocomplete = 'off'
  input.addEventListener('change', () => {
    void savePurchase(item.id, input.value)
  })
  purchase.append(input)

  row.append(itemCell, cert, purchase)
  return row
}

function pendingSalesCard(items: PsaPendingSale[]): HTMLElement {
  const card = el('section', 'card wide')
  const header = el('div', 'card-header')
  header.append(el('h2', undefined, 'Pending sales'))
  card.append(header)
  const total =
    snapshot?.status === 'ready' ? formatUsd(snapshot.pendingSalesTotal) : formatUsd(0)
  card.append(el('p', 'note bid-note', `${cardsLabel(items.length)} processing payout · ${total}`))
  const list = el('div', 'bid-list')
  const block = el('section', 'bid-section sell-psa-pending')
  const head = el('div', 'bid-row bid-head')
  for (const label of ['Item', 'Cert', 'Purchase', 'Listing', 'Payout', 'Margin']) {
    head.append(el('span', undefined, label))
  }
  block.append(head)
  for (const item of items) block.append(pendingSaleRow(item))
  list.append(block)
  card.append(list)
  return card
}

function pendingSaleRow(item: PsaPendingSale): HTMLElement {
  const row = el('div', 'bid-row')
  const itemCell = el('div', 'bid-item')
  const name = el('button', 'bid-name')
  name.type = 'button'
  name.append(el('span', 'bid-status is-waiting', 'Processing'))
  const title = el('span', 'bid-title', item.name)
  title.addEventListener('mouseenter', () => showTitleTip(title, item.name))
  title.addEventListener('mouseleave', hideTitleTip)
  name.append(title)
  name.addEventListener('click', () => {
    void openListing(psaCardUrl(item.id))
  })
  itemCell.append(name)

  const cert = el('div', 'bid-money')
  cert.append(el('span', 'bid-figure bid-cert', item.certNumber ?? '—'))

  const purchase = el('label', 'bid-market')
  const input = el('input')
  input.type = 'text'
  input.inputMode = 'decimal'
  input.placeholder = 'Cost'
  input.value = item.purchasePrice === null ? '' : String(item.purchasePrice)
  input.autocomplete = 'off'
  input.addEventListener('change', () => {
    void savePurchase(item.id, input.value)
  })
  purchase.append(input)

  const listing = el('div', 'bid-money')
  listing.append(el('span', 'bid-figure', money(item.listingPrice)))
  const payout = el('div', 'bid-money')
  payout.append(el('span', 'bid-figure', money(item.payout)))
  const margin = el('div', 'bid-money')
  margin.append(el('span', 'bid-figure', money(item.margin)))

  row.append(itemCell, cert, purchase, listing, payout, margin)
  return row
}

function vaultedRow(item: PsaVaultedCard): HTMLElement {
  const row = el('div', 'bid-row')
  const itemCell = el('div', 'bid-item')
  const name = el('button', 'bid-name')
  name.type = 'button'
  if (item.listed) name.append(el('span', 'bid-status is-winning', 'Listed'))
  const title = el('span', 'bid-title', item.name)
  title.addEventListener('mouseenter', () => showTitleTip(title, item.name))
  title.addEventListener('mouseleave', hideTitleTip)
  name.append(title)
  name.addEventListener('click', () => {
    void openListing(psaCardUrl(item.id))
  })
  itemCell.append(name)
  if (item.listed && item.ebayItemId) {
    const ebay = el('button', 'icon-button ebay-link')
    ebay.type = 'button'
    ebay.setAttribute('aria-label', 'Open eBay listing')
    ebay.title = 'Open eBay listing'
    ebay.append(shoppingBagIcon())
    ebay.addEventListener('click', () => {
      void openEbayListing(psaEbayUrl(item.ebayItemId!))
    })
    itemCell.append(ebay)
  }

  const cert = el('div', 'bid-money')
  cert.append(el('span', 'bid-figure bid-cert', item.certNumber ?? '—'))

  const purchase = el('label', 'bid-market')
  const input = el('input')
  input.type = 'text'
  input.inputMode = 'decimal'
  input.placeholder = 'Cost'
  input.value = item.purchasePrice === null ? '' : String(item.purchasePrice)
  input.autocomplete = 'off'
  input.addEventListener('change', () => {
    void savePurchase(item.id, input.value)
  })
  purchase.append(input)

  const green = el('div', 'bid-money')
  green.append(el('span', 'bid-figure', money(item.greenValue)))

  const listing = el('div', 'bid-money')
  listing.append(el('span', 'bid-figure', money(item.listingPrice)))
  const payout = el('div', 'bid-money')
  payout.append(el('span', 'bid-figure', money(item.projectedPayout)))
  const margin = el('div', 'bid-money')
  margin.append(el('span', 'bid-figure', money(item.margin)))
  const countCell = (value: number | null): HTMLElement => {
    const cell = el('div', 'bid-money')
    cell.append(el('span', 'bid-figure', value === null ? '—' : formatCount(value)))
    return cell
  }
  const views = countCell(item.views24h)
  const totalWatchers = countCell(item.totalWatchers)
  const watchers1d = countCell(item.watchers1d)
  const watchers7d = countCell(item.watchers7d)
  const partnerOffer = el('div', 'bid-money')
  partnerOffer.append(el('span', 'bid-figure', money(item.partnerOffer)))
  const listedDays = el('div', 'bid-money')
  const daysListed =
    item.listed && typeof item.listedAt === 'number' && Number.isFinite(item.listedAt)
      ? daysBetween(Math.floor(item.listedAt / 86_400_000), Math.floor(Date.now() / 86_400_000))
      : item.listed
        ? item.daysListed
        : null
  listedDays.append(el('span', 'bid-figure', days(daysListed)))
  const owned = el('div', 'bid-money')
  const daysVaulted =
    item.vaultedDay !== null && item.vaultedDay !== undefined
      ? daysBetween(item.vaultedDay, Math.floor(Date.now() / 86_400_000))
      : item.daysVaulted
  owned.append(el('span', 'bid-figure', days(daysVaulted)))
  row.append(
    itemCell,
    cert,
    purchase,
    green,
    listing,
    payout,
    margin,
    views,
    totalWatchers,
    watchers1d,
    watchers7d,
    partnerOffer,
    listedDays,
    owned
  )
  return row
}

async function openListing(url: string): Promise<void> {
  if (!window.redCheeks) return
  const result = await window.redCheeks.openPsaListing(url)
  if (!result.ok) {
    banner = { text: result.message, tone: 'error' }
    requestRender()
  }
}

async function openEbayListing(url: string): Promise<void> {
  if (!window.redCheeks) return
  const result = await window.redCheeks.openPsaEbayListing(url)
  if (!result.ok) {
    banner = { text: result.message, tone: 'error' }
    requestRender()
  }
}

async function savePurchase(id: string, raw: string): Promise<void> {
  if (!window.redCheeks) return
  const purchasePrice = parsePurchasePrice(raw)
  const result = await window.redCheeks.updatePsaItem({ id, purchasePrice })
  snapshot = result
  banner = result.status === 'error' ? { text: result.message, tone: 'error' } : null
  requestRender()
}

async function signInToPsa(): Promise<void> {
  if (!window.redCheeks) return
  const token = ++progressToken
  busy = 'sign-in'
  banner = null
  steps = [{ id: 'open', label: 'Opening PSA Vault' }]
  requestRender()
  const stop = watchProgress(token, 'sign-in')
  const result = await window.redCheeks.signInToPsa()
  stop()
  if (token !== progressToken) return
  busy = null
  if (!result.ok) {
    snapshot = { status: 'error', message: result.message }
    steps = []
    requestRender()
    return
  }
  await loadPsaSelling(true)
}

async function signOut(): Promise<void> {
  if (!window.redCheeks) return
  const token = ++progressToken
  busy = 'sign-out'
  banner = null
  steps = [{ id: 'sign-out', label: 'Signing out of PSA Vault' }]
  requestRender()
  const result = await window.redCheeks.signOutOfPsa()
  if (token !== progressToken) return
  busy = null
  steps = []
  snapshot = result.ok ? { status: 'signed-out' } : { status: 'error', message: result.message }
  requestRender()
}

export async function loadPsaSelling(refresh: boolean): Promise<void> {
  if (!window.redCheeks) {
    snapshot = { status: 'error', message: 'Open the Red Cheeks app to load PSA Vault.' }
    requestRender()
    return
  }
  const token = ++progressToken
  busy = 'load'
  banner = null
  steps = [{ id: 'load', label: 'Loading your vault' }]
  requestRender()
  const stop = watchProgress(token, 'selling')
  const [result] = await Promise.all([window.redCheeks.getPsaSelling({ refresh }), refreshCompsConnection()])
  stop()
  if (token !== progressToken) return
  snapshot = result
  busy = null
  steps = []
  requestRender()
}
