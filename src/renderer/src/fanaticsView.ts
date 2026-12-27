import {
  formatMarketComparison,
  parseMarketPrice,
  pushLoadStep,
  type BidPlacement,
  type FanaticsItem,
  type FanaticsSnapshot,
  type LoadStep
} from '../../shared/fanatics'
import { formatCount, formatUsd } from '../../shared/present'

type Banner = { text: string; tone: 'info' | 'error' }
type Busy = 'load' | 'sign-in' | 'sign-out' | 'sample' | 'cardladder' | 'alt-sign-in' | 'alt-sign-out' | null
type CardLadderConnection = { email: string; hasPassword: boolean }

let requestRender = (): void => {}
let titleTip: HTMLElement | null = null
let snapshot: FanaticsSnapshot | null = null
let cardLadder: CardLadderConnection | null = null
let altSignedIn = false
let busy: Busy = null
let banner: Banner | null = null
let steps: LoadStep[] = []
let progressToken = 0
let watchChain: Promise<void> = Promise.resolve()

export function bindFanatics(render: () => void): void {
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

function heartIcon(filled: boolean): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  const shape = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  shape.setAttribute(
    'd',
    'M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z'
  )
  if (filled) shape.setAttribute('fill', 'currentColor')
  else {
    shape.setAttribute('fill', 'none')
    shape.setAttribute('stroke', 'currentColor')
    shape.setAttribute('stroke-width', '1.75')
  }
  svg.append(shape)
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

function statusLabel(status: FanaticsItem['status']): string {
  if (status === 'winning') return 'Winning'
  if (status === 'outbid') return 'Outbid'
  return ''
}

function extensionLabel(extension: NonNullable<FanaticsItem['extension']>): string {
  return extension === 'next-window' ? 'Next window' : 'Needs bid'
}

export function fanaticsPanel(): HTMLElement {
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
    stack.append(cardLadderCard())
    stack.append(altCard())
    return stack
  }

  stack.append(overviewCard())
  if (snapshot.status === 'ready') stack.append(listCard())
  stack.append(cardLadderCard())
  stack.append(altCard())
  if (banner && snapshot.status !== 'ready') {
    stack.append(el('p', banner.tone === 'error' ? 'note error' : 'note', banner.text))
  }
  return stack
}

function cardLadderCard(): HTMLElement {
  const card = el('section', 'card')
  card.append(el('h2', undefined, 'Card Ladder'))
  card.append(
    el(
      'p',
      'lede',
      'Save your Card Ladder email and password. Clicking a Fanatics item name opens that cert on Card Ladder, signed in with this login. The password is encrypted on this Mac.'
    )
  )

  const email = el('input')
  email.id = 'cardladder-email'
  email.type = 'email'
  email.autocomplete = 'username'
  email.value = cardLadder?.email ?? ''
  email.placeholder = 'Card Ladder email'

  const password = el('input')
  password.id = 'cardladder-password'
  password.type = 'password'
  password.autocomplete = 'current-password'
  password.placeholder = cardLadder?.hasPassword ? 'Password saved — enter to replace' : 'Card Ladder password'

  for (const [labelText, input] of [
    ['Email', email],
    ['Password', password]
  ] as const) {
    const label = el('label', 'ebay-field')
    label.append(labelText, input)
    card.append(label)
  }

  const actions = el('div', 'ebay-actions')
  const save = el('button', 'primary', 'Save Card Ladder login')
  save.type = 'button'
  save.disabled = busy !== null
  save.addEventListener('click', () => {
    void saveCardLadderLogin(email.value, password.value)
  })
  actions.append(save)
  if (cardLadder?.hasPassword) {
    const clear = el('button', 'secondary', 'Clear Card Ladder login')
    clear.type = 'button'
    clear.disabled = busy !== null
    clear.addEventListener('click', () => {
      void clearCardLadderLogin()
    })
    actions.append(clear)
  }
  card.append(actions)
  return card
}

function altCard(): HTMLElement {
  const card = el('section', 'card')
  card.append(el('h2', undefined, 'Alt'))
  card.append(
    el(
      'p',
      'lede',
      'Clicking a Fanatics item name opens that cert on Alt with the Alt session from Auctions and Selling. Sign in here if Alt still needs a login. After your email, Alt texts a code to your phone.'
    )
  )
  if (altSignedIn) {
    card.append(el('p', 'note', 'Signed in to Alt. This session is shared with Alt Auctions and Alt Selling.'))
    const signOutAlt = el('button', 'fanatics-sign-out', 'Sign out of Alt')
    signOutAlt.type = 'button'
    signOutAlt.disabled = busy !== null
    signOutAlt.addEventListener('click', () => {
      void signOutOfAlt()
    })
    card.append(signOutAlt)
  } else {
    const signIn = el('button', 'primary', 'Sign in to Alt')
    signIn.type = 'button'
    signIn.disabled = busy !== null
    signIn.addEventListener('click', () => {
      void signInToAlt()
    })
    card.append(signIn)
  }
  if (busy === 'alt-sign-in' || busy === 'alt-sign-out') card.append(stepList())
  if (banner && snapshot?.status !== 'ready' && snapshot?.status !== 'signed-out' && snapshot?.status !== 'error') {
    card.append(el('p', banner.tone === 'error' ? 'note error' : 'note', banner.text))
  }
  return card
}

function loadingCard(): HTMLElement {
  const card = el('section', 'card')
  card.append(el('h2', undefined, 'Fanatics Auctions'))
  if (shownSteps().length > 0) card.append(stepList())
  return card
}

function shownSteps(): LoadStep[] {
  if (steps.length > 0) return steps
  if (busy === 'sign-out') return [{ id: 'sign-out', label: 'Signing out of Fanatics' }]
  if (busy === 'sign-in') return [{ id: 'open', label: 'Opening Fanatics Collect' }]
  if (busy === 'alt-sign-out') return [{ id: 'alt-sign-out', label: 'Signing out of Alt' }]
  if (busy === 'alt-sign-in') return [{ id: 'open', label: 'Opening Alt' }]
  if (busy === 'load') return [{ id: 'load', label: 'Loading your bids' }]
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
  if (!window.redCheeks) return () => {}
  return window.redCheeks.onFanaticsProgress((step) => {
    if (token !== progressToken) return
    steps = pushLoadStep(steps, step)
    requestRender()
  })
}

function watchAltProgress(token: number): () => void {
  if (!window.redCheeks) return () => {}
  return window.redCheeks.onAltProgress((step) => {
    if (token !== progressToken) return
    steps = pushLoadStep(steps, step)
    requestRender()
  })
}

function signInCard(error: string | null): HTMLElement {
  const card = el('section', 'card')
  card.append(el('h2', undefined, 'Fanatics Auctions'))
  card.append(
    el(
      'p',
      'lede',
      'Sign in to Fanatics Collect to see your weekly auction bids. Red Cheeks opens Fanatics so you can sign in there, then keeps the session on this Mac.'
    )
  )
  const signIn = el('button', 'primary', 'Sign in to Fanatics Collect')
  signIn.type = 'button'
  signIn.disabled = busy !== null
  signIn.addEventListener('click', () => {
    void signInToFanatics()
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
  header.append(el('h2', undefined, 'Fanatics Auctions'))
  const refresh = el('button', 'icon-button')
  refresh.type = 'button'
  refresh.setAttribute('aria-label', 'Refresh')
  refresh.title = 'Refresh'
  refresh.disabled = busy !== null
  refresh.append(refreshIcon())
  refresh.addEventListener('click', () => {
    void loadFanatics(true)
  })
  header.append(refresh)
  card.append(header)

  if (!snapshot || snapshot.status === 'empty') {
    card.append(el('p', 'lede', snapshot?.status === 'empty' ? snapshot.message : 'No bids or watched lots in the current weekly auction.'))
    card.append(signOutButton())
    return card
  }
  if (snapshot.status !== 'ready') return card

  if (snapshot.auctionName) card.append(el('p', 'eyebrow auction-name', snapshot.auctionName))
  const metrics = el('div', 'metrics fanatics-metrics has-watch-count')
  for (const metric of [
    { label: 'Winning', value: formatCount(snapshot.winningCount) },
    { label: 'Outbid', value: formatCount(snapshot.outbidCount) },
    { label: 'Watched', value: formatCount(snapshot.watchingCount) },
    { label: 'Winning bids', value: formatUsd(snapshot.winningCurrentTotal) },
    { label: 'Winning max bids', value: formatUsd(snapshot.winningMaxTotal) }
  ]) {
    const block = el('div', 'metric')
    block.append(el('p', 'metric-label', metric.label), el('p', 'metric-value', metric.value))
    metrics.append(block)
  }
  card.append(metrics)
  card.append(el('p', 'note', "Totals include the 20% buyer's premium."))
  card.append(signOutButton())
  return card
}

function signOutButton(): HTMLButtonElement {
  const button = el('button', 'fanatics-sign-out', 'Sign out of Fanatics')
  button.type = 'button'
  button.disabled = busy !== null
  button.addEventListener('click', () => {
    void signOut()
  })
  return button
}

function listCard(): HTMLElement {
  const card = el('section', 'card wide')
  card.append(el('h2', undefined, 'Bids'))
  card.append(el('p', 'note bid-note', "Current and max bids include the 20% buyer's premium."))
  if (!snapshot || snapshot.status === 'empty') {
    card.append(el('p', 'lede', snapshot?.status === 'empty' ? snapshot.message : 'No bids or watched lots in the current weekly auction.'))
    return card
  }
  if (snapshot.status !== 'ready') return card

  const list = el('div', 'bid-list')
  for (const section of snapshot.sections) {
    const block = el('section', 'bid-section has-watch')
    if (section.refresh) {
      const header = el('div', 'bid-section-header')
      header.append(el('h3', undefined, section.title))
      const refresh = el('button', 'icon-button')
      refresh.type = 'button'
      refresh.setAttribute('aria-label', 'Refresh watched lots')
      refresh.title = 'Refresh watched lots'
      refresh.disabled = busy !== null
      refresh.append(refreshIcon())
      refresh.addEventListener('click', () => {
        void refreshWatching()
      })
      header.append(refresh)
      block.append(header)
    } else {
      block.append(el('h3', undefined, section.title))
    }
    if (section.items.length === 0) {
      block.append(el('p', 'note section-empty', 'No unbid watched lots in this auction yet.'))
    } else {
      const head = el('div', 'bid-row bid-head')
      for (const label of ['Item', 'Watch', 'Actions', 'Current bid', 'Max bid', 'Market price', 'Profit']) {
        head.append(el('span', undefined, label))
      }
      block.append(head)
      for (const item of section.items) block.append(bidRow(item))
    }
    list.append(block)
  }
  card.append(list)
  if (banner) card.append(el('p', banner.tone === 'error' ? 'note error' : 'note', banner.text))
  return card
}

function bidRow(item: FanaticsItem): HTMLElement {
  const row = el('div', 'bid-row')
  const name = el('button', 'bid-name')
  name.type = 'button'
  const label = statusLabel(item.status)
  if (label) name.append(el('span', `bid-status is-${item.status}`, label))
  if (item.closed) name.append(el('span', 'bid-status is-ended', 'Ended'))
  if (item.extension) {
    const extension = el('span', `bid-status is-${item.extension}`, extensionLabel(item.extension))
    extension.title = item.extension === 'next-window' ? 'Extended to the next window' : 'A bid is needed to extend this item'
    name.append(extension)
  }
  const title = el('span', 'bid-title', item.name)
  title.addEventListener('mouseenter', () => showTitleTip(title, item.name))
  title.addEventListener('mouseleave', hideTitleTip)
  name.append(title)
  name.addEventListener('click', (event) => {
    event.stopPropagation()
    void openItemPages(item)
  })
  row.addEventListener('click', () => {
    void openListing(item.url)
  })

  const watch = el('button', item.watching ? 'watch-button is-on' : 'watch-button')
  watch.type = 'button'
  watch.setAttribute('aria-label', item.watching ? `Unwatch ${item.name}` : `Watch ${item.name}`)
  watch.setAttribute('aria-pressed', item.watching ? 'true' : 'false')
  watch.disabled = busy !== null
  watch.append(heartIcon(item.watching))
  watch.addEventListener('click', (event) => {
    event.stopPropagation()
    watchChain = watchChain.then(() => toggleWatch(item)).catch(() => undefined)
  })

  const current = el('div', 'bid-money')
  current.append(el('span', 'bid-figure', money(item.currentBid)))
  const max = el('div', 'bid-money')
  max.append(el('span', 'bid-figure', money(item.maxBid)))

  const market = el('label', 'bid-market')
  const input = el('input')
  input.type = 'text'
  input.inputMode = 'decimal'
  input.placeholder = 'Market'
  input.autocomplete = 'off'
  input.setAttribute('aria-label', `Market price for ${item.name}`)
  if (item.marketPrice !== null) input.value = String(item.marketPrice)
  const compare = el('p', 'bid-compare')
  const paint = () => {
    const parsed = parseMarketPrice(input.value)
    compare.textContent = parsed.ok && parsed.value !== null ? formatMarketComparison(item.currentBid, item.maxBid, parsed.value) : ''
  }
  paint()
  input.addEventListener('input', paint)
  market.addEventListener('click', (event) => event.stopPropagation())
  const marketPrice = (): number | null => {
    const parsed = parseMarketPrice(input.value)
    return parsed.ok ? parsed.value : item.marketPrice
  }
  input.addEventListener('blur', () => {
    const parsed = parseMarketPrice(input.value)
    if (!parsed.ok) {
      input.value = item.marketPrice === null ? '' : String(item.marketPrice)
      paint()
      return
    }
    if (parsed.value === item.marketPrice) return
    void applyNote(item, { marketPrice: parsed.value, placement: item.placement })
  })
  market.append(input)

  const actions = el('div', 'bid-actions')
  actions.append(
    actionButton(item.placement === 'pinned' ? 'Unpin' : 'Pin', () => {
      void applyNote(item, { marketPrice: marketPrice(), placement: item.placement === 'pinned' ? 'auto' : 'pinned' })
    }),
    actionButton(item.placement === 'hidden' ? 'Unhide' : 'Hide', () => {
      void applyNote(item, { marketPrice: marketPrice(), placement: item.placement === 'hidden' ? 'auto' : 'hidden' })
    })
  )

  row.append(name, watch, actions, current, max, market, compare)
  return row
}

function actionButton(label: string, onClick: () => void): HTMLButtonElement {
  const button = el('button', 'bid-action', label)
  button.type = 'button'
  button.disabled = busy !== null
  button.addEventListener('click', (event) => {
    event.stopPropagation()
    onClick()
  })
  return button
}

async function openListing(url: string): Promise<void> {
  if (!window.redCheeks) return
  const opened = await window.redCheeks.openFanaticsListing(url)
  if (!opened.ok) {
    banner = { text: opened.message, tone: 'error' }
    requestRender()
  }
}

async function openItemPages(item: FanaticsItem): Promise<void> {
  if (!window.redCheeks) return
  const opened = await window.redCheeks.openFanaticsItemPages({
    url: item.url,
    certNumber: item.certNumber,
    grader: item.grader
  })
  if (!opened.ok) {
    banner = { text: opened.message, tone: 'error' }
    requestRender()
  }
}

async function refreshCardLadderConnection(): Promise<void> {
  if (!window.redCheeks?.getCardLadderConnection) {
    cardLadder = { email: '', hasPassword: false }
    return
  }
  cardLadder = await window.redCheeks.getCardLadderConnection()
}

async function refreshAltSession(): Promise<void> {
  if (!window.redCheeks?.getAltSession) {
    altSignedIn = false
    return
  }
  altSignedIn = (await window.redCheeks.getAltSession()).signedIn
}

async function signInToAlt(): Promise<void> {
  if (!window.redCheeks) return
  const token = ++progressToken
  busy = 'alt-sign-in'
  banner = null
  steps = [{ id: 'open', label: 'Opening Alt' }]
  const stop = watchAltProgress(token)
  requestRender()
  const signedIn = await window.redCheeks.signInToAlt()
  stop()
  if (token !== progressToken) return
  await refreshAltSession()
  busy = null
  steps = []
  banner = signedIn.ok ? { text: 'Signed in to Alt.', tone: 'info' } : { text: signedIn.message, tone: 'error' }
  requestRender()
}

async function signOutOfAlt(): Promise<void> {
  if (!window.redCheeks) return
  busy = 'alt-sign-out'
  banner = null
  steps = [{ id: 'alt-sign-out', label: 'Signing out of Alt' }]
  requestRender()
  const signedOut = await window.redCheeks.signOutOfAlt()
  await refreshAltSession()
  busy = null
  steps = []
  banner = signedOut.ok ? { text: 'Signed out of Alt.', tone: 'info' } : { text: signedOut.message, tone: 'error' }
  requestRender()
}

async function saveCardLadderLogin(email: string, password: string): Promise<void> {
  if (!window.redCheeks?.saveCardLadderConnection) return
  busy = 'cardladder'
  banner = null
  requestRender()
  const result = await window.redCheeks.saveCardLadderConnection({ email, password })
  await refreshCardLadderConnection()
  busy = null
  banner = result.ok ? { text: 'Card Ladder login saved.', tone: 'info' } : { text: result.message, tone: 'error' }
  requestRender()
}

async function clearCardLadderLogin(): Promise<void> {
  if (!window.redCheeks?.clearCardLadderConnection) return
  busy = 'cardladder'
  banner = null
  requestRender()
  const result = await window.redCheeks.clearCardLadderConnection()
  await refreshCardLadderConnection()
  busy = null
  banner = result.ok ? { text: 'Card Ladder login cleared.', tone: 'info' } : { text: result.message, tone: 'error' }
  requestRender()
}

async function applyNote(item: FanaticsItem, note: { marketPrice: number | null; placement: BidPlacement }): Promise<void> {
  if (!window.redCheeks) return
  const result = await window.redCheeks.updateFanaticsItem({ id: item.id, ...note })
  snapshot = result
  banner = result.status === 'error' ? { text: result.message, tone: 'error' } : null
  requestRender()
}

async function toggleWatch(item: FanaticsItem): Promise<void> {
  if (!window.redCheeks) return
  const result = await window.redCheeks.toggleFanaticsWatch({ id: item.id, watching: !item.watching })
  snapshot = result
  banner = result.status === 'error' ? { text: result.message, tone: 'error' } : null
  requestRender()
}

async function refreshWatching(): Promise<void> {
  if (!window.redCheeks) return
  busy = 'sample'
  banner = null
  requestRender()
  const result = await window.redCheeks.getFanaticsBoard({ refresh: false, reshuffleWatching: true })
  snapshot = result
  busy = null
  banner = result.status === 'error' ? { text: result.message, tone: 'error' } : null
  requestRender()
}

async function signInToFanatics(): Promise<void> {
  if (!window.redCheeks) return
  const token = ++progressToken
  busy = 'sign-in'
  banner = null
  steps = [{ id: 'open', label: 'Opening Fanatics Collect' }]
  const stop = watchProgress(token)
  requestRender()
  const signedIn = await window.redCheeks.signInToFanatics()
  stop()
  if (token !== progressToken) return
  if (!signedIn.ok) {
    busy = null
    steps = []
    snapshot = { status: 'signed-out' }
    banner = { text: signedIn.message, tone: 'error' }
    requestRender()
    return
  }
  await loadFanatics(true)
}

async function signOut(): Promise<void> {
  if (!window.redCheeks) return
  progressToken += 1
  busy = 'sign-out'
  steps = [{ id: 'sign-out', label: 'Signing out of Fanatics' }]
  requestRender()
  const signedOut = await window.redCheeks.signOutOfFanatics()
  busy = null
  steps = []
  snapshot = { status: 'signed-out' }
  banner = signedOut.ok ? null : { text: signedOut.message, tone: 'error' }
  requestRender()
}

export async function loadFanatics(refresh: boolean): Promise<void> {
  if (!window.redCheeks) {
    snapshot = { status: 'error', message: 'Open the Red Cheeks app to read Fanatics Collect.' }
    requestRender()
    return
  }
  const token = ++progressToken
  banner = null
  steps = []
  await refreshCardLadderConnection()
  await refreshAltSession()
  const session = await window.redCheeks.getFanaticsSession()
  if (token !== progressToken) return
  if (!session.signedIn) {
    busy = null
    snapshot = { status: 'signed-out' }
    requestRender()
    return
  }
  busy = 'load'
  const stop = watchProgress(token)
  requestRender()
  const result = await window.redCheeks.getFanaticsBoard({ refresh, reshuffleWatching: false })
  stop()
  if (token !== progressToken) return
  snapshot = result
  busy = null
  steps = []
  requestRender()
}
