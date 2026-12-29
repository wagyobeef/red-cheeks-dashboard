import { cardLadderCertUrl, isCardLadderCertUrl, normalizeGradeCert } from '../shared/certPages'
import { closeSignedInChrome, fanaticsChromeSite, withSignedInChrome, type SignedInSite } from './fanaticsChrome'
import { UserFacingError, logSafe } from './errors'
import {
  clearCardLadderCredentials,
  getCardLadderConnectionState,
  getCardLadderCredentials,
  saveCardLadderCredentials,
  type CardLadderConnectionState
} from './cardLadderStore'

const LOGIN_URL = 'https://app.cardladder.com/login'
export const cardLadderChromeSite: SignedInSite = {
  id: 'cardladder',
  host: 'https://app.cardladder.com',
  domain: '.cardladder.com'
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitForReady(evaluate: (expression: string) => Promise<unknown>): Promise<void> {
  const deadline = Date.now() + 12_000
  while (Date.now() < deadline) {
    const ready = await evaluate('document.readyState')
    if (ready === 'complete' || ready === 'interactive') return
    await delay(200)
  }
}

async function loginFormVisible(evaluate: (expression: string) => Promise<unknown>): Promise<boolean> {
  return (await evaluate('Boolean(document.querySelector("#email") && document.querySelector("#password"))')) === true
}

async function pageLooksSignedOut(evaluate: (expression: string) => Promise<unknown>): Promise<boolean> {
  if (await loginFormVisible(evaluate)) return true
  return (
    (await evaluate(
      `(() => {
        const text = (document.body && document.body.innerText || '').slice(0, 400);
        return /\\bLogin\\b/.test(text) && !/Sign out|Log out|Account/i.test(text);
      })()`
    )) === true
  )
}

function fillLoginScript(email: string, password: string): string {
  return `(() => {
    const setValue = (selector, value) => {
      const input = document.querySelector(selector);
      if (!(input instanceof HTMLInputElement)) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    };
    if (!setValue('#email', ${JSON.stringify(email)}) || !setValue('#password', ${JSON.stringify(password)})) return false;
    const submit = document.querySelector('button[type="submit"]');
    if (!(submit instanceof HTMLButtonElement)) return false;
    submit.click();
    return true;
  })()`
}

async function signInCardLadder(page: { open: (url: string) => Promise<void>; evaluate: (expression: string) => Promise<unknown> }): Promise<void> {
  const credentials = getCardLadderCredentials()
  if (!credentials) return
  await page.open(LOGIN_URL)
  await waitForReady(page.evaluate)
  const formDeadline = Date.now() + 8_000
  while (Date.now() < formDeadline && !(await loginFormVisible(page.evaluate))) await delay(200)
  if (!(await loginFormVisible(page.evaluate))) return

  const filled = await page.evaluate(fillLoginScript(credentials.email, credentials.password))
  if (filled !== true) throw new UserFacingError('Card Ladder sign-in could not be completed.')

  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    await delay(400)
    if (!(await loginFormVisible(page.evaluate))) return
  }
  throw new UserFacingError('Card Ladder sign-in failed. Check the saved email and password.')
}

export function cardLadderConnection(): CardLadderConnectionState {
  return getCardLadderConnectionState()
}

export function saveCardLadderLogin(input: { email: string; password: string }): void {
  saveCardLadderCredentials(input)
}

export async function clearCardLadderLogin(): Promise<void> {
  clearCardLadderCredentials()
  await closeSignedInChrome(cardLadderChromeSite)
}

export async function openCardLadderCertPage(certNumber: string, grader: string | null): Promise<string | null> {
  const cert = normalizeGradeCert(certNumber)
  if (!cert) throw new UserFacingError('That Card Ladder cert page could not be opened.')
  const url = cardLadderCertUrl(cert, grader)
  if (!isCardLadderCertUrl(url)) throw new UserFacingError('That Card Ladder cert page could not be opened.')

  return withSignedInChrome(
    fanaticsChromeSite,
    async (page) => {
      await page.open(url)
      await waitForReady(page.evaluate)
      await delay(800)
      if (!getCardLadderCredentials()) return page.tab()
      try {
        if (await pageLooksSignedOut(page.evaluate)) {
          await signInCardLadder(page)
          await page.open(url)
        }
      } catch (error) {
        logSafe(error)
        if (error instanceof UserFacingError) throw error
        throw new UserFacingError('Card Ladder could not be opened.')
      }
      return page.tab()
    },
    { cookieSite: cardLadderChromeSite }
  )
}
