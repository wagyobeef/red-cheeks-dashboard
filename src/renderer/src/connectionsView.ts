import { CONNECTION_IDS, CONNECTION_LABELS, type ConnectionId } from '../../shared/connections'
import { pushLoadStep, type LoadStep } from '../../shared/fanatics'

type Banner = { text: string; tone: 'info' | 'error' }

type ConnectionStatus = {
  connected: boolean
  detail: string
}

type Draft = {
  cardladderEmail: string
  cardladderPassword: string
  ebayClientId: string
  ebayClientSecret: string
  ebayRuName: string
  compsApiKey: string
  gixenUsername: string
  gixenPassword: string
  googleClientId: string
  googleClientSecret: string
  googleSpreadsheet: string
}

let requestRender = (): void => {}
let onChanged: () => void = () => {}
let open = false
let scrollTo: ConnectionId | null = null
let focusModal = false
let awaitingRefresh = false
let busy: ConnectionId | 'load' | null = null
let banner: Banner | null = null
let steps: LoadStep[] = []
let progressToken = 0
let statuses: Record<ConnectionId, ConnectionStatus> = emptyStatuses()
let draft: Draft = emptyDraft()
let saved = {
  cardladderHasPassword: false,
  ebayHasSecret: false,
  ebayCallback: '',
  compsSaved: false,
  gixenHasPassword: false,
  googleHasSecret: false
}

function emptyStatuses(): Record<ConnectionId, ConnectionStatus> {
  return {
    cardladder: { connected: false, detail: '' },
    fanatics: { connected: false, detail: '' },
    alt: { connected: false, detail: '' },
    psa: { connected: false, detail: '' },
    ebay: { connected: false, detail: '' },
    comps: { connected: false, detail: '' },
    gixen: { connected: false, detail: '' },
    google: { connected: false, detail: '' }
  }
}

function emptyDraft(): Draft {
  return {
    cardladderEmail: '',
    cardladderPassword: '',
    ebayClientId: '',
    ebayClientSecret: '',
    ebayRuName: '',
    compsApiKey: '',
    gixenUsername: '',
    gixenPassword: '',
    googleClientId: '',
    googleClientSecret: '',
    googleSpreadsheet: ''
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

export function bindConnections(render: () => void, changed: () => void): void {
  requestRender = render
  onChanged = changed
}

export async function refreshConnections(): Promise<void> {
  if (!window.redCheeks) return
  const [google, cardladder, fanatics, alt, psa, ebay, comps, gixen] = await Promise.all([
    window.redCheeks.getConnection(),
    window.redCheeks.getCardLadderConnection(),
    window.redCheeks.getFanaticsSession(),
    window.redCheeks.getAltSession(),
    window.redCheeks.getPsaSession(),
    window.redCheeks.getEbayConnection(),
    window.redCheeks.getCompsConnection(),
    window.redCheeks.getGixenSession()
  ])

  statuses = {
    cardladder: {
      connected: Boolean(cardladder.email && cardladder.hasPassword),
      detail: cardladder.email
    },
    fanatics: { connected: fanatics.signedIn, detail: '' },
    alt: { connected: alt.signedIn, detail: '' },
    psa: { connected: psa.signedIn, detail: '' },
    ebay: { connected: ebay.signedIn, detail: '' },
    comps: { connected: comps.hasApiKey, detail: '' },
    gixen: { connected: gixen.signedIn, detail: gixen.username },
    google: { connected: google.signedIn && Boolean(google.spreadsheetId), detail: '' }
  }
  saved = {
    cardladderHasPassword: cardladder.hasPassword,
    ebayHasSecret: ebay.hasClientSecret,
    ebayCallback: ebay.callbackUrl,
    compsSaved: comps.hasApiKey,
    gixenHasPassword: gixen.hasPassword,
    googleHasSecret: google.hasClientSecret
  }
  if (!draft.cardladderEmail) draft.cardladderEmail = cardladder.email
  if (!draft.ebayClientId) draft.ebayClientId = ebay.clientId
  if (!draft.ebayRuName) draft.ebayRuName = ebay.ruName
  if (!draft.gixenUsername) draft.gixenUsername = gixen.username
  if (!draft.googleClientId) draft.googleClientId = google.clientId
  if (!draft.googleSpreadsheet) draft.googleSpreadsheet = google.spreadsheetId
}

export function openConnections(focus?: ConnectionId): void {
  open = true
  scrollTo = focus ?? null
  focusModal = true
  awaitingRefresh = true
  banner = null
  requestRender()
  void refreshConnections().then(() => {
    awaitingRefresh = false
    if (open) requestRender()
  })
}

export function closeConnections(): void {
  open = false
  scrollTo = null
  focusModal = false
  awaitingRefresh = false
  banner = null
  steps = []
  requestRender()
}

export function connectionsButton(): HTMLButtonElement {
  const button = el('button', 'connections-link', 'Edit Connections')
  button.type = 'button'
  button.addEventListener('click', () => openConnections())
  return button
}

export function integrationRow(ids: readonly ConnectionId[]): HTMLElement {
  const row = el('div', 'integration-row')
  for (const id of ids) {
    const label = CONNECTION_LABELS[id]
    if (statuses[id].connected) {
      row.append(el('span', 'integration-status', `${label} connected`))
      continue
    }
    const prompt = el('button', 'integration-connect', `Connect ${label}`)
    prompt.type = 'button'
    prompt.addEventListener('click', () => openConnections(id))
    row.append(prompt)
  }
  return row
}

export function disconnectedPanel(title: string, message: string | null, ids: readonly ConnectionId[]): HTMLElement {
  const stack = el('div', 'stack')
  const card = el('section', 'card')
  card.append(el('h2', undefined, title))
  if (message) card.append(el('p', 'note error', message))
  stack.append(card, integrationRow(ids))
  return stack
}

export function connectionsModal(): HTMLElement | null {
  if (!open) return null
  const overlay = el('div', 'modal-overlay')
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) closeConnections()
  })
  const dialog = el('div', 'modal connections-modal')
  dialog.setAttribute('role', 'dialog')
  dialog.setAttribute('aria-modal', 'true')
  dialog.setAttribute('aria-labelledby', 'connections-title')
  const header = el('div', 'card-header')
  const title = el('h2', undefined, 'Edit Connections')
  title.id = 'connections-title'
  const close = el('button', 'secondary', 'Close')
  close.type = 'button'
  close.addEventListener('click', () => closeConnections())
  header.append(title, close)
  dialog.append(header)
  if (banner) dialog.append(el('p', banner.tone === 'error' ? 'note error' : 'note', banner.text))
  if (steps.length > 0) dialog.append(stepList())
  for (const id of CONNECTION_IDS) dialog.append(connectionSection(id))
  overlay.append(dialog)
  overlay.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeConnections()
  })
  queueMicrotask(() => {
    if (!focusModal) return
    if (!scrollTo) {
      dialog.querySelector<HTMLElement>('button, input')?.focus()
    } else {
      const target = dialog.querySelector<HTMLElement>(`#connection-${scrollTo}`)
      target?.scrollIntoView({ block: 'start' })
      target?.querySelector<HTMLElement>('input, button')?.focus()
    }
    if (!awaitingRefresh) {
      scrollTo = null
      focusModal = false
    }
  })
  return overlay
}

function connectionSection(id: ConnectionId): HTMLElement {
  const section = el('section', 'connection-block')
  section.id = `connection-${id}`
  section.append(el('h3', undefined, CONNECTION_LABELS[id]))
  section.append(
    el('p', 'note', statuses[id].connected ? `${CONNECTION_LABELS[id]} connected` : `${CONNECTION_LABELS[id]} is not connected`)
  )
  if (id === 'cardladder') section.append(cardladderFields())
  else if (id === 'ebay') section.append(ebayFields())
  else if (id === 'comps') section.append(compsFields())
  else if (id === 'gixen') section.append(gixenFields())
  else if (id === 'google') section.append(googleFields())
  else section.append(siteSignIn(id))
  if (statuses[id].connected || hasSaved(id)) {
    const clear = el('button', 'secondary', 'Clear')
    clear.type = 'button'
    clear.disabled = busy !== null
    clear.addEventListener('click', () => {
      void clearConnection(id)
    })
    section.append(clear)
  }
  return section
}

function hasSaved(id: ConnectionId): boolean {
  if (id === 'cardladder') return saved.cardladderHasPassword || Boolean(draft.cardladderEmail)
  if (id === 'ebay') return saved.ebayHasSecret || Boolean(draft.ebayClientId || draft.ebayRuName)
  if (id === 'comps') return saved.compsSaved
  if (id === 'gixen') return saved.gixenHasPassword || Boolean(draft.gixenUsername)
  if (id === 'google') return saved.googleHasSecret || Boolean(draft.googleClientId || draft.googleSpreadsheet)
  return statuses[id].connected
}

function siteSignIn(id: 'fanatics' | 'alt' | 'psa'): HTMLElement {
  const wrap = el('div', 'connection-actions')
  const note =
    id === 'alt'
      ? 'Sign in on Alt. After your email, Alt texts a code to your phone.'
      : id === 'psa'
        ? 'Sign in on Collectors.com / PSA Vault. The session is saved after two-factor authentication.'
        : 'Sign in on Fanatics Collect.'
  wrap.append(el('p', 'lede', note))
  if (!statuses[id].connected) {
    const button = el('button', 'primary', `Sign in to ${CONNECTION_LABELS[id]}`)
    button.type = 'button'
    button.disabled = busy !== null
    button.addEventListener('click', () => {
      void signInSite(id)
    })
    wrap.append(button)
  }
  return wrap
}

function cardladderFields(): HTMLElement {
  const wrap = el('div', 'connection-fields')
  wrap.append(
    field('cardladder-email', 'Email', draft.cardladderEmail, 'email', (value) => {
      draft.cardladderEmail = value
    }),
    field('cardladder-password', 'Password', draft.cardladderPassword, 'password', (value) => {
      draft.cardladderPassword = value
    }, saved.cardladderHasPassword ? 'Password saved — enter to replace' : 'Cardladder password')
  )
  wrap.append(actionButton('Save', () => void saveCardladder()))
  return wrap
}

function ebayFields(): HTMLElement {
  const wrap = el('div', 'connection-fields')
  wrap.append(
    field('ebay-client-id', 'App ID', draft.ebayClientId, 'text', (value) => {
      draft.ebayClientId = value
    }),
    field('ebay-client-secret', 'Cert ID', draft.ebayClientSecret, 'password', (value) => {
      draft.ebayClientSecret = value
    }, saved.ebayHasSecret ? 'Cert ID saved — enter to replace' : 'Cert ID'),
    field('ebay-ru-name', 'RuName', draft.ebayRuName, 'text', (value) => {
      draft.ebayRuName = value
    })
  )
  if (saved.ebayCallback) wrap.append(el('p', 'note', `Auth Accepted URL: ${saved.ebayCallback}`))
  const actions = el('div', 'connection-actions')
  actions.append(actionButton('Save', () => void saveEbay()))
  if (!statuses.ebay.connected) actions.append(actionButton('Sign in to eBay API', () => void signInEbay(), true))
  wrap.append(actions)
  return wrap
}

function compsFields(): HTMLElement {
  const wrap = el('div', 'connection-fields')
  wrap.append(
    field('comps-api-key', 'API key', draft.compsApiKey, 'password', (value) => {
      draft.compsApiKey = value
    }, saved.compsSaved ? 'API key saved — enter to replace' : 'Comps API key')
  )
  wrap.append(actionButton('Save', () => void saveComps()))
  return wrap
}

function gixenFields(): HTMLElement {
  const wrap = el('div', 'connection-fields')
  wrap.append(
    field('gixen-username', 'Username', draft.gixenUsername, 'text', (value) => {
      draft.gixenUsername = value
    }),
    field('gixen-password', 'Password', draft.gixenPassword, 'password', (value) => {
      draft.gixenPassword = value
    }, saved.gixenHasPassword ? 'Password saved — enter to replace' : 'Gixen password')
  )
  wrap.append(actionButton('Save', () => void saveGixen()))
  return wrap
}

function googleFields(): HTMLElement {
  const wrap = el('div', 'connection-fields')
  wrap.append(
    field('client-id', 'Google OAuth client ID', draft.googleClientId, 'text', (value) => {
      draft.googleClientId = value
    }),
    field('client-secret', 'Google OAuth client secret', draft.googleClientSecret, 'password', (value) => {
      draft.googleClientSecret = value
    }, saved.googleHasSecret ? 'Saved on this Mac' : undefined),
    field('spreadsheet', 'Spreadsheet URL or ID', draft.googleSpreadsheet, 'text', (value) => {
      draft.googleSpreadsheet = value
    })
  )
  const actions = el('div', 'connection-actions')
  actions.append(actionButton('Save', () => void saveGoogle(false)))
  if (!statuses.google.connected) actions.append(actionButton('Sign in with Google', () => void saveGoogle(true), true))
  wrap.append(actions)
  return wrap
}

function field(
  id: string,
  label: string,
  value: string,
  type: string,
  onInput: (value: string) => void,
  placeholder?: string
): HTMLLabelElement {
  const wrap = el('label', 'connection-field')
  wrap.htmlFor = id
  wrap.append(label)
  const input = el('input')
  input.id = id
  input.type = type
  input.value = value
  input.autocomplete = 'off'
  input.disabled = busy !== null
  if (placeholder) input.placeholder = placeholder
  input.addEventListener('input', () => onInput(input.value))
  wrap.append(input)
  return wrap
}

function actionButton(label: string, onClick: () => void, primary = false): HTMLButtonElement {
  const button = el('button', primary ? 'primary' : 'secondary', label)
  button.type = 'button'
  button.disabled = busy !== null
  button.addEventListener('click', onClick)
  return button
}

function stepList(): HTMLOListElement {
  const list = el('ol', 'load-steps')
  list.setAttribute('aria-live', 'polite')
  steps.forEach((step, index) => {
    const current = index === steps.length - 1
    const item = el('li', current ? 'is-current' : 'is-done', step.label)
    if (current) item.setAttribute('aria-current', 'step')
    list.append(item)
  })
  return list
}

function watchProgress(token: number, listen: (listener: (step: LoadStep) => void) => () => void): () => void {
  return listen((step) => {
    if (token !== progressToken) return
    steps = pushLoadStep(steps, step)
    requestRender()
  })
}

async function finish(ok: boolean, message: string): Promise<void> {
  await refreshConnections()
  busy = null
  steps = []
  banner = { text: message, tone: ok ? 'info' : 'error' }
  if (ok) {
    draft.cardladderPassword = ''
    draft.ebayClientSecret = ''
    draft.compsApiKey = ''
    draft.gixenPassword = ''
    draft.googleClientSecret = ''
    onChanged()
  }
  requestRender()
}

async function saveCardladder(): Promise<void> {
  if (!window.redCheeks) return
  busy = 'cardladder'
  banner = null
  requestRender()
  const result = await window.redCheeks.saveCardLadderConnection({
    email: draft.cardladderEmail,
    password: draft.cardladderPassword
  })
  await finish(result.ok, result.ok ? 'Cardladder login saved.' : result.message)
}

async function saveEbay(): Promise<void> {
  if (!window.redCheeks) return
  busy = 'ebay'
  banner = null
  requestRender()
  const result = await window.redCheeks.saveEbayConnection({
    clientId: draft.ebayClientId,
    clientSecret: draft.ebayClientSecret,
    ruName: draft.ebayRuName
  })
  await finish(result.ok, result.ok ? 'eBay API settings saved.' : result.message)
}

async function signInEbay(): Promise<void> {
  if (!window.redCheeks) return
  busy = 'ebay'
  banner = null
  requestRender()
  const savedResult = await window.redCheeks.saveEbayConnection({
    clientId: draft.ebayClientId,
    clientSecret: draft.ebayClientSecret,
    ruName: draft.ebayRuName
  })
  if (!savedResult.ok) {
    await finish(false, savedResult.message)
    return
  }
  const result = await window.redCheeks.signInToEbay()
  await finish(result.ok, result.ok ? 'Signed in to the eBay API.' : result.message)
}

async function saveComps(): Promise<void> {
  if (!window.redCheeks) return
  busy = 'comps'
  banner = null
  requestRender()
  const result = await window.redCheeks.saveCompsApiKey({ apiKey: draft.compsApiKey })
  await finish(result.ok, result.ok ? 'Comps API key saved.' : result.message)
}

async function saveGixen(): Promise<void> {
  if (!window.redCheeks) return
  busy = 'gixen'
  banner = null
  requestRender()
  const savedResult = await window.redCheeks.saveGixenConnection({
    username: draft.gixenUsername,
    password: draft.gixenPassword
  })
  if (!savedResult.ok) {
    await finish(false, savedResult.message)
    return
  }
  const result = await window.redCheeks.signInToGixen()
  await finish(result.ok, result.ok ? 'Gixen connected.' : result.message)
}

async function saveGoogle(thenSignIn: boolean): Promise<void> {
  if (!window.redCheeks) return
  busy = 'google'
  banner = null
  requestRender()
  const savedResult = await window.redCheeks.saveConnection({
    clientId: draft.googleClientId,
    clientSecret: draft.googleClientSecret,
    spreadsheet: draft.googleSpreadsheet
  })
  if (!savedResult.ok || !thenSignIn) {
    await finish(savedResult.ok, savedResult.ok ? 'Saved.' : savedResult.message)
    return
  }
  const result = await window.redCheeks.signIn()
  await finish(result.ok, result.ok ? 'Signed in to Google Sheets.' : result.message)
}

async function signInSite(id: 'fanatics' | 'alt' | 'psa'): Promise<void> {
  if (!window.redCheeks) return
  const token = ++progressToken
  busy = id
  banner = null
  steps = [{ id: 'open', label: id === 'alt' ? 'Opening Alt' : id === 'psa' ? 'Opening PSA Vault' : 'Opening Fanatics Collect' }]
  const stop =
    id === 'fanatics'
      ? watchProgress(token, (listener) => window.redCheeks!.onFanaticsProgress(listener))
      : id === 'alt'
        ? watchProgress(token, (listener) => window.redCheeks!.onAltProgress(listener))
        : watchProgress(token, (listener) => window.redCheeks!.onPsaProgress(listener))
  requestRender()
  const result =
    id === 'fanatics'
      ? await window.redCheeks.signInToFanatics()
      : id === 'alt'
        ? await window.redCheeks.signInToAlt()
        : await window.redCheeks.signInToPsa()
  stop()
  if (token !== progressToken) return
  await finish(result.ok, result.ok ? `${CONNECTION_LABELS[id]} connected.` : result.message)
}

async function clearConnection(id: ConnectionId): Promise<void> {
  if (!window.redCheeks) return
  busy = id
  banner = null
  requestRender()
  const result =
    id === 'cardladder'
      ? await window.redCheeks.clearCardLadderConnection()
      : id === 'fanatics'
        ? await window.redCheeks.signOutOfFanatics()
        : id === 'alt'
          ? await window.redCheeks.signOutOfAlt()
          : id === 'psa'
            ? await window.redCheeks.signOutOfPsa()
            : id === 'ebay'
              ? await window.redCheeks.clearEbayConnection()
              : id === 'comps'
                ? await window.redCheeks.clearCompsApiKey()
                : id === 'gixen'
                  ? await window.redCheeks.signOutOfGixen()
                  : await window.redCheeks.clearConnection()
  if (result.ok) {
    if (id === 'cardladder') draft.cardladderEmail = ''
    if (id === 'ebay') {
      draft.ebayClientId = ''
      draft.ebayRuName = ''
    }
    if (id === 'gixen') draft.gixenUsername = ''
    if (id === 'google') {
      draft.googleClientId = ''
      draft.googleSpreadsheet = ''
    }
  }
  await finish(result.ok, result.ok ? `${CONNECTION_LABELS[id]} cleared.` : result.message)
}
