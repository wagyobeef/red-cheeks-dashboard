import { pushLoadStep, type LoadStep } from '../../shared/fanatics'
import { formatCount, formatUsd } from '../../shared/present'
import {
  formatRemainingTime,
  parseScheduledBid,
  type EbayAuctionsSnapshot,
  type EbaySnipe,
  type EbayWatchItem
} from '../../shared/ebayAuctions'

type Banner = { text: string; tone: 'info' | 'error' }
type Busy = 'load' | 'sign-in' | 'sign-out' | 'save' | 'ebay' | null
type GixenConnection = { username: string; hasPassword: boolean; signedIn: boolean }
type EbayConnection = {
  clientId: string
  hasClientSecret: boolean
  ruName: string
  signedIn: boolean
  callbackUrl: string
}

let requestRender = (): void => {}
let titleTip: HTMLElement | null = null
let snapshot: EbayAuctionsSnapshot | null = null
let gixenConnection: GixenConnection | null = null
let ebayConnection: EbayConnection | null = null
let busy: Busy = null
let banner: Banner | null = null
let steps: LoadStep[] = []
let progressToken = 0
const pendingIds = new Set<string>()
let refreshingWatchlist = false

export function bindEbayAuctions(render: () => void): void {
  requestRender = render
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

function money(value: number | null): string {
  return value === null ? '—' : formatUsd(value)
}

export function ebayAuctionsPanel(): HTMLElement {
  hideTitleTip()
  const stack = el('div', 'stack')
  if (busy === 'load' || busy === 'sign-out' || !snapshot) {
    stack.append(loadingCard())
    return stack
  }

  if (snapshot.status === 'signed-out' || snapshot.status === 'error') {
    stack.append(signInCard(snapshot.status === 'error' ? snapshot.message : null))
    stack.append(ebayApiCard())
    return stack
  }

  stack.append(overviewCard())
  if (snapshot.status === 'ready') {
    stack.append(listCard(snapshot.snipes))
    stack.append(watchlistCard(snapshot.watchlist, snapshot.ebaySignedIn, snapshot.watchlistMessage))
  }
  stack.append(ebayApiCard())
  if (banner) stack.append(el('p', banner.tone === 'error' ? 'note error' : 'note', banner.text))
  return stack
}

function loadingCard(): HTMLElement {
  const card = el('section', 'card')
  card.append(el('h2', undefined, 'eBay Auctions'))
  if (shownSteps().length > 0) card.append(stepList())
  return card
}

function shownSteps(): LoadStep[] {
  if (steps.length > 0) return steps
  if (busy === 'sign-out') return [{ id: 'sign-out', label: 'Clearing Gixen credentials' }]
  if (busy === 'sign-in') return [{ id: 'sign-in', label: 'Signing in to Gixen' }]
  if (busy === 'save') return [{ id: 'save', label: 'Saving Gixen credentials' }]
  if (busy === 'load') return [{ id: 'load', label: 'Loading your snipes' }]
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

function watchProgress(token: number): () => void {
  if (!window.redCheeks?.onEbayAuctionsProgress) return () => {}
  return window.redCheeks.onEbayAuctionsProgress((step) => {
    if (token !== progressToken) return
    steps = pushLoadStep(steps, step)
    requestRender()
  })
}

function signInCard(error: string | null): HTMLElement {
  const card = el('section', 'card')
  card.append(el('h2', undefined, 'eBay Auctions'))
  card.append(
    el(
      'p',
      'lede',
      'Enter your Gixen username and password to load My Snipes. The password is encrypted on this Mac.'
    )
  )

  const username = el('input')
  username.id = 'gixen-username'
  username.type = 'text'
  username.autocomplete = 'username'
  username.value = gixenConnection?.username ?? ''
  username.placeholder = 'Gixen username'

  const password = el('input')
  password.id = 'gixen-password'
  password.type = 'password'
  password.autocomplete = 'current-password'
  password.placeholder = gixenConnection?.hasPassword ? 'Password saved — enter to replace' : 'Gixen password'

  for (const [labelText, input] of [
    ['Username', username],
    ['Password', password]
  ] as const) {
    const label = el('label', 'ebay-field')
    label.append(labelText, input)
    card.append(label)
  }

  const actions = el('div', 'ebay-actions')
  const save = el('button', 'secondary', 'Save credentials')
  save.type = 'button'
  save.disabled = busy !== null
  save.addEventListener('click', () => {
    void saveGixenSettings(username.value, password.value)
  })
  actions.append(save)

  const signIn = el('button', 'primary', 'Sign in to Gixen')
  signIn.type = 'button'
  signIn.disabled = busy !== null
  signIn.addEventListener('click', () => {
    void connectGixen(username.value, password.value)
  })
  actions.append(signIn)
  card.append(actions)

  if (busy === 'sign-in' || busy === 'save') card.append(stepList())
  if (error) card.append(el('p', 'note error', error))
  if (banner) card.append(el('p', banner.tone === 'error' ? 'note error' : 'note', banner.text))
  return card
}

function overviewCard(): HTMLElement {
  const card = el('section', 'card wide')
  const header = el('div', 'card-header')
  header.append(el('h2', undefined, 'eBay Auctions'))
  const refresh = el('button', 'icon-button')
  refresh.type = 'button'
  refresh.setAttribute('aria-label', 'Refresh')
  refresh.title = 'Refresh'
  refresh.disabled = busy !== null
  refresh.append(refreshIcon())
  refresh.addEventListener('click', () => {
    void loadEbayAuctions(true)
  })
  header.append(refresh)
  card.append(header)

  if (!snapshot || snapshot.status === 'empty') {
    card.append(
      el('p', 'lede', snapshot?.status === 'empty' ? snapshot.message : 'No scheduled snipes on Gixen.')
    )
    card.append(signOutButton())
    return card
  }
  if (snapshot.status !== 'ready') return card

  const metrics = el('div', 'metrics')
  for (const metric of [
    { label: 'Winning', value: formatCount(snapshot.winningCount) },
    { label: 'Winning bids', value: formatUsd(snapshot.winningTotal) }
  ]) {
    const block = el('div', 'metric')
    block.append(el('p', 'metric-label', metric.label), el('p', 'metric-value', metric.value))
    metrics.append(block)
  }
  card.append(metrics)
  card.append(
    el('p', 'note', 'Winning means the scheduled snipe is still above the current auction price on Gixen.')
  )
  card.append(signOutButton())
  return card
}

function signOutButton(): HTMLButtonElement {
  const node = el('button', undefined, 'Clear Gixen credentials')
  node.type = 'button'
  node.disabled = busy !== null
  node.addEventListener('click', () => {
    void signOutOfGixen()
  })
  return node
}

function listCard(items: EbaySnipe[]): HTMLElement {
  const card = el('section', 'card wide')
  const header = el('div', 'card-header')
  header.append(el('h2', undefined, 'Scheduled snipes'))
  const clean = el('button', undefined, 'Clean')
  clean.type = 'button'
  clean.disabled = busy !== null
  clean.addEventListener('click', () => {
    void cleanEndedSnipes()
  })
  header.append(clean)
  card.append(header)
  card.append(
    el(
      'p',
      'note bid-note',
      `${formatCount(items.length)} ${items.length === 1 ? 'snipe' : 'snipes'} · ending soonest first`
    )
  )
  const list = el('div', 'bid-list')
  const block = el('section', 'bid-section ebay-snipes')
  const head = el('div', 'bid-row bid-head')
  for (const label of ['Item', 'Seller', 'Remaining', 'Current', 'Scheduled', '']) {
    head.append(el('span', undefined, label))
  }
  block.append(head)
  for (const item of items) block.append(snipeRow(item))
  list.append(block)
  card.append(list)
  return card
}

function snipeRow(item: EbaySnipe): HTMLElement {
  const row = el('div', 'bid-row')
  const itemCell = el('div', 'bid-item')
  const name = el('button', 'bid-name')
  name.type = 'button'
  name.append(
    el('span', item.winning ? 'bid-status is-winning' : 'bid-status is-waiting', item.winning ? 'Winning' : 'Behind')
  )
  const title = el('span', 'bid-title', item.name)
  name.append(title)
  name.addEventListener('mouseenter', () => showTitleTip(name, item.name))
  name.addEventListener('mouseleave', hideTitleTip)
  name.addEventListener('click', () => {
    void openListing(item.ebayUrl)
  })
  itemCell.append(name)

  const seller = el('div', 'bid-money')
  seller.append(el('span', 'bid-figure bid-seller', item.seller ?? '—'))

  const remaining = el('div', 'bid-money')
  remaining.append(
    el('span', 'bid-figure bid-remaining', formatRemainingTime(item.remainingSeconds, item.remainingLabel))
  )

  const current = el('div', 'bid-money')
  current.append(el('span', 'bid-figure', money(item.currentBid)))

  const scheduled = el('div', 'bid-money')
  scheduled.append(el('span', 'bid-figure', money(item.scheduledBid)))

  const actions = el('div', 'bid-row-actions ebay-snipe-actions')
  const input = el('input')
  input.type = 'text'
  input.inputMode = 'decimal'
  input.placeholder = 'New bid'
  input.autocomplete = 'off'
  input.disabled = busy !== null || pendingIds.has(item.id)
  input.value = ''

  const update = el('button', 'ebay-snipe-button', 'Update')
  update.type = 'button'
  update.disabled = busy !== null || pendingIds.has(item.id)
  update.addEventListener('click', () => {
    void updateSnipe(item.id, input.value)
  })

  const remove = el('button', 'ebay-snipe-button', 'Delete')
  remove.type = 'button'
  remove.disabled = busy !== null || pendingIds.has(item.id)
  remove.addEventListener('click', () => {
    void deleteSnipe(item.id)
  })

  actions.append(input, update, remove)
  row.append(itemCell, seller, remaining, current, scheduled, actions)
  return row
}

function watchlistCard(
  items: EbayWatchItem[],
  ebaySignedIn: boolean,
  watchlistMessage: string | null
): HTMLElement {
  const card = el('section', 'card wide')
  const header = el('div', 'card-header')
  header.append(el('h2', undefined, 'Watchlist'))
  const refresh = el('button', refreshingWatchlist ? 'icon-button is-spinning' : 'icon-button')
  refresh.type = 'button'
  refresh.setAttribute('aria-label', 'Refresh watchlist')
  refresh.title = 'Refresh watchlist'
  refresh.disabled = busy !== null || refreshingWatchlist
  refresh.append(refreshIcon())
  refresh.addEventListener('click', () => {
    void refreshWatchlist()
  })
  header.append(refresh)
  card.append(header)
  if (!ebaySignedIn || items.length === 0) {
    card.append(
      el(
        'p',
        'note bid-note',
        watchlistMessage ||
          (ebaySignedIn
            ? 'No active auction items on your eBay watchlist (or all are already scheduled).'
            : 'Sign in to the eBay API below to load your watchlist.')
      )
    )
    return card
  }

  card.append(
    el(
      'p',
      'note bid-note',
      `${formatCount(items.length)} ${items.length === 1 ? 'item' : 'items'} · ending soonest first · not already sniped`
    )
  )
  if (watchlistMessage) card.append(el('p', 'note', watchlistMessage))

  const list = el('div', 'bid-list')
  const block = el('section', 'bid-section ebay-watchlist')
  const head = el('div', 'bid-row bid-head')
  for (const label of ['Item', 'Seller', 'Cert', 'Remaining', 'Current', '']) {
    head.append(el('span', undefined, label))
  }
  block.append(head)
  for (const item of items) block.append(watchRow(item))
  list.append(block)
  card.append(list)
  return card
}

function watchRow(item: EbayWatchItem): HTMLElement {
  const row = el('div', 'bid-row')
  const itemCell = el('div', 'bid-item')
  const name = el('button', 'bid-name')
  name.type = 'button'
  const title = el('span', 'bid-title', item.name)
  name.append(title)
  name.addEventListener('mouseenter', () => showTitleTip(name, item.name))
  name.addEventListener('mouseleave', hideTitleTip)
  name.addEventListener('click', () => {
    void openListing(item.ebayUrl)
  })
  itemCell.append(name)

  const seller = el('div', 'bid-money')
  seller.append(el('span', 'bid-figure bid-seller', item.seller ?? '—'))

  const cert = el('div', 'bid-money')
  cert.append(el('span', 'bid-figure bid-cert', item.certNumber ?? '—'))

  const remaining = el('div', 'bid-money')
  remaining.append(
    el('span', 'bid-figure bid-remaining', formatRemainingTime(item.remainingSeconds, item.remainingLabel))
  )

  const current = el('div', 'bid-money')
  current.append(el('span', 'bid-figure', money(item.currentBid)))

  const actions = el('div', 'bid-row-actions ebay-snipe-actions')
  const input = el('input')
  input.type = 'text'
  input.inputMode = 'decimal'
  input.placeholder = 'Bid'
  input.autocomplete = 'off'
  input.disabled = busy !== null || pendingIds.has(item.id)
  input.value = ''

  const schedule = el('button', 'ebay-snipe-button', 'Schedule')
  schedule.type = 'button'
  schedule.disabled = busy !== null || pendingIds.has(item.id)
  schedule.addEventListener('click', () => {
    void scheduleSnipe(item.id, input.value)
  })

  actions.append(input, schedule)
  row.append(itemCell, seller, cert, remaining, current, actions)
  return row
}

async function openListing(url: string): Promise<void> {
  if (!window.redCheeks?.openEbayAuctionListing) return
  const result = await window.redCheeks.openEbayAuctionListing(url)
  if (!result.ok) {
    banner = { text: result.message, tone: 'error' }
    requestRender()
  }
}

async function updateSnipe(id: string, raw: string): Promise<void> {
  if (!window.redCheeks?.updateEbaySnipe) return
  const scheduledBid = parseScheduledBid(raw)
  if (scheduledBid === null) {
    banner = { text: 'Enter a scheduled bid greater than 0.', tone: 'error' }
    requestRender()
    return
  }
  pendingIds.add(id)
  banner = null
  requestRender()
  const next = await window.redCheeks.updateEbaySnipe({ id, scheduledBid })
  pendingIds.delete(id)
  snapshot = next
  if (next.status === 'error') banner = { text: next.message, tone: 'error' }
  else banner = { text: 'Scheduled bid updated on Gixen.', tone: 'info' }
  requestRender()
}

async function deleteSnipe(id: string): Promise<void> {
  if (!window.redCheeks?.deleteEbaySnipe) return
  pendingIds.add(id)
  banner = null
  requestRender()
  const next = await window.redCheeks.deleteEbaySnipe({ id })
  pendingIds.delete(id)
  snapshot = next
  if (next.status === 'error') banner = { text: next.message, tone: 'error' }
  else banner = { text: 'Snipe deleted on Gixen.', tone: 'info' }
  requestRender()
}

async function cleanEndedSnipes(): Promise<void> {
  if (!window.redCheeks?.purgeOldEbaySnipes) return
  busy = 'load'
  banner = null
  requestRender()
  const next = await window.redCheeks.purgeOldEbaySnipes()
  busy = null
  snapshot = next
  if (next.status === 'error') banner = { text: next.message, tone: 'error' }
  else banner = { text: 'Ended auctions cleaned on Gixen.', tone: 'info' }
  requestRender()
}

async function scheduleSnipe(id: string, raw: string): Promise<void> {
  if (!window.redCheeks?.createEbaySnipe) return
  const scheduledBid = parseScheduledBid(raw)
  if (scheduledBid === null) {
    banner = { text: 'Enter a scheduled bid greater than 0.', tone: 'error' }
    requestRender()
    return
  }
  pendingIds.add(id)
  banner = null
  requestRender()
  const next = await window.redCheeks.createEbaySnipe({ id, scheduledBid })
  pendingIds.delete(id)
  snapshot = next
  if (next.status === 'error') banner = { text: next.message, tone: 'error' }
  else banner = { text: 'Snipe scheduled on Gixen.', tone: 'info' }
  requestRender()
}

async function refreshGixenConnection(): Promise<void> {
  if (!window.redCheeks?.getGixenSession) return
  gixenConnection = await window.redCheeks.getGixenSession()
}

async function saveGixenSettings(username: string, password: string): Promise<void> {
  if (!window.redCheeks?.saveGixenConnection) return
  busy = 'save'
  banner = null
  requestRender()
  const result = await window.redCheeks.saveGixenConnection({ username, password })
  await refreshGixenConnection()
  busy = null
  if (!result.ok) {
    banner = { text: result.message, tone: 'error' }
    requestRender()
    return
  }
  banner = { text: 'Gixen credentials saved.', tone: 'info' }
  requestRender()
}

async function connectGixen(username: string, password: string): Promise<void> {
  if (!window.redCheeks?.saveGixenConnection || !window.redCheeks.signInToGixen) return
  busy = 'sign-in'
  banner = null
  steps = []
  const token = ++progressToken
  const stop = watchProgress(token)
  requestRender()

  if (password.trim() || !gixenConnection?.hasPassword) {
    const saved = await window.redCheeks.saveGixenConnection({ username, password })
    if (!saved.ok) {
      stop()
      busy = null
      snapshot = { status: 'error', message: saved.message }
      requestRender()
      return
    }
  }

  const result = await window.redCheeks.signInToGixen()
  await refreshGixenConnection()
  stop()
  busy = null
  if (!result.ok) {
    snapshot = { status: 'error', message: result.message }
    requestRender()
    return
  }
  await loadEbayAuctions(true)
}

async function signOutOfGixen(): Promise<void> {
  if (!window.redCheeks?.signOutOfGixen) return
  busy = 'sign-out'
  banner = null
  steps = []
  requestRender()
  const result = await window.redCheeks.signOutOfGixen()
  await refreshGixenConnection()
  busy = null
  snapshot = result.ok ? { status: 'signed-out' } : { status: 'error', message: result.message }
  requestRender()
}

function ebayApiCard(): HTMLElement {
  const card = el('section', 'card')
  card.append(el('h2', undefined, 'eBay API'))
  card.append(
    el(
      'p',
      'note',
      'The watchlist uses the eBay API. Credentials are encrypted on this Mac.'
    )
  )

  const clientId = el('input')
  clientId.id = 'ebay-client-id'
  clientId.type = 'text'
  clientId.autocomplete = 'off'
  clientId.value = ebayConnection?.clientId ?? ''
  clientId.placeholder = 'App ID (Client ID)'

  const clientSecret = el('input')
  clientSecret.id = 'ebay-client-secret'
  clientSecret.type = 'password'
  clientSecret.autocomplete = 'off'
  clientSecret.placeholder = ebayConnection?.hasClientSecret ? 'Cert ID saved — enter to replace' : 'Cert ID (Client Secret)'

  const ruName = el('input')
  ruName.id = 'ebay-ru-name'
  ruName.type = 'text'
  ruName.autocomplete = 'off'
  ruName.value = ebayConnection?.ruName ?? ''
  ruName.placeholder = 'RuName'

  for (const [labelText, input] of [
    ['App ID', clientId],
    ['Cert ID', clientSecret],
    ['RuName', ruName]
  ] as const) {
    const label = el('label', 'ebay-field')
    label.append(labelText, input)
    card.append(label)
  }

  if (ebayConnection?.callbackUrl) {
    card.append(el('p', 'note', `Auth Accepted URL: ${ebayConnection.callbackUrl}`))
  }

  const actions = el('div', 'ebay-actions')
  const save = el('button', 'secondary', 'Save credentials')
  save.type = 'button'
  save.disabled = busy !== null
  save.addEventListener('click', () => {
    void saveEbaySettings(clientId.value, clientSecret.value, ruName.value)
  })
  actions.append(save)

  if (ebayConnection?.signedIn) {
    const signOutEbay = el('button', 'secondary', 'Sign out of eBay API')
    signOutEbay.type = 'button'
    signOutEbay.disabled = busy !== null
    signOutEbay.addEventListener('click', () => {
      void signOutEbayApi()
    })
    actions.append(signOutEbay)
    card.append(el('p', 'note', 'Signed in to the eBay API.'))
  } else {
    const signInEbay = el('button', 'primary', 'Sign in to eBay API')
    signInEbay.type = 'button'
    signInEbay.disabled = busy !== null
    signInEbay.addEventListener('click', () => {
      void signInEbayApi()
    })
    actions.append(signInEbay)
  }
  card.append(actions)
  return card
}

async function refreshEbayConnection(): Promise<void> {
  if (!window.redCheeks?.getEbayConnection) {
    ebayConnection = null
    return
  }
  ebayConnection = await window.redCheeks.getEbayConnection()
}

async function saveEbaySettings(clientId: string, clientSecret: string, ruName: string): Promise<void> {
  if (!window.redCheeks) return
  busy = 'ebay'
  banner = null
  requestRender()
  const result = await window.redCheeks.saveEbayConnection({ clientId, clientSecret, ruName })
  await refreshEbayConnection()
  busy = null
  banner = result.ok
    ? { text: 'eBay API credentials saved.', tone: 'info' }
    : { text: result.message, tone: 'error' }
  requestRender()
}

async function signInEbayApi(): Promise<void> {
  if (!window.redCheeks) return
  busy = 'ebay'
  banner = null
  requestRender()
  const result = await window.redCheeks.signInToEbay()
  await refreshEbayConnection()
  busy = null
  banner = result.ok
    ? { text: 'Signed in to the eBay API.', tone: 'info' }
    : { text: result.message, tone: 'error' }
  await loadEbayAuctions(true)
}

async function signOutEbayApi(): Promise<void> {
  if (!window.redCheeks) return
  busy = 'ebay'
  banner = null
  requestRender()
  const result = await window.redCheeks.signOutOfEbay()
  await refreshEbayConnection()
  busy = null
  banner = result.ok
    ? { text: 'Signed out of the eBay API.', tone: 'info' }
    : { text: result.message, tone: 'error' }
  await loadEbayAuctions(true)
}

async function refreshWatchlist(): Promise<void> {
  if (!window.redCheeks?.refreshEbayWatchlist || refreshingWatchlist) return
  refreshingWatchlist = true
  requestRender()
  try {
    const next = await window.redCheeks.refreshEbayWatchlist()
    if (next.status === 'error') {
      banner = { text: next.message, tone: 'error' }
    } else {
      snapshot = next
      banner = null
    }
  } catch {
    banner = { text: 'The eBay watchlist could not be refreshed.', tone: 'error' }
  } finally {
    refreshingWatchlist = false
    requestRender()
  }
}

export async function loadEbayAuctions(refresh: boolean): Promise<void> {
  if (!window.redCheeks?.getEbayAuctionsBoard) {
    snapshot = { status: 'error', message: 'Open the Red Cheeks app to load eBay auctions.' }
    requestRender()
    return
  }
  await Promise.all([refreshGixenConnection(), refreshEbayConnection()])
  busy = 'load'
  banner = null
  steps = []
  const token = ++progressToken
  const stop = watchProgress(token)
  requestRender()
  const next = await window.redCheeks.getEbayAuctionsBoard({ refresh })
  stop()
  busy = null
  snapshot = next
  requestRender()
}
