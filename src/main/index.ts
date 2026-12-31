import { app, BrowserWindow, ipcMain, shell, type WebContents } from 'electron'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { homeOverviewForSheet, type YearSelection } from '../shared/aggregate'
import type { LoadStep } from '../shared/fanatics'
import { altSellingBoard } from './altSelling'
import { sellingBoard } from './fanaticsSelling'
import {
  hasStoredPsaSession,
  openPsaListing,
  parsePsaItemOpen,
  parsePsaUpdate,
  psaSellingBoard,
  setPsaSellingLikesListener,
  signInToPsa,
  signOutOfPsa,
  updatePsaItem
} from './psa'
import { EBAY_OAUTH_CALLBACK, signInToEbay, signOutOfEbay } from './ebayAuth'
import { clearEbayConnection, getEbayConnectionState, saveEbayConnection } from './ebayStore'
import { checkCompsApiKey, clearCompsRefreshError } from './compsApi'
import { clearCompsApiKey, hasCompsApiKey, saveCompsApiKey } from './compsStore'
import { refreshPsaCompsAfterKeyChange } from './psa'
import { isPsaEbayUrl, type PsaSellingSnapshot } from '../shared/psaSelling'
import {
  createEbaySnipe,
  deleteEbaySnipe,
  ebayAuctionsBoard,
  refreshEbayWatchlist,
  purgeOldEbaySnipes,
  getGixenConnectionState,
  openEbayListing,
  saveGixenConnection,
  signInToGixen,
  signOutOfGixen,
  updateEbaySnipe
} from './gixen'
import {
  altBoard,
  hasStoredAltSession,
  openAltCertPage,
  openAltListing,
  openAltListingBesideResearch,
  parseAltItemOpen,
  parseAltUpdate,
  parseAltWatch,
  resolveAltListingCert,
  signInToAlt,
  signOutOfAlt,
  toggleAltWatch,
  updateAltItem
} from './alt'
import { parseSpreadsheetId } from '../shared/spreadsheetId'
import { UserFacingError, logSafe } from './errors'
import {
  fanaticsBoard,
  hasStoredFanaticsSession,
  openFanaticsListing,
  parseFanaticsItemOpen,
  parseFanaticsUpdate,
  parseFanaticsWatch,
  signInToFanatics,
  signOutOfFanatics,
  toggleFanaticsWatch,
  updateFanaticsItem
} from './fanatics'
import { cardLadderConnection, clearCardLadderLogin, openCardLadderCertPage, saveCardLadderLogin } from './cardLadder'
import { fanaticsChromeSite, focusChromeTab } from './fanaticsChrome'
import { getAccessToken, readWorkbook, signIn } from './google'
import { getInventoryOverview, parsePhysicalUpdate, updatePhysicalInventory } from './inventory'
import { clearConnection, clearRefreshToken, getConnectionState, getSecrets, saveConnection } from './store'

const dirname = path.dirname(fileURLToPath(import.meta.url))
let sheetCache: {
  spreadsheetId: string
  overall: unknown[][] | null
  allMonths: unknown[][] | null
  monthSheets: { title: string; rows: unknown[][] }[]
} | null = null

function clearSheetCache(): void {
  sheetCache = null
}

function requestedYear(input: unknown): YearSelection | null {
  if (typeof input !== 'object' || input === null || !('year' in input)) return null
  const year = input.year
  if (year === 'all') return 'all'
  return typeof year === 'number' && Number.isInteger(year) ? year : null
}

function requestedMonthlyYear(input: unknown): number | null {
  if (typeof input !== 'object' || input === null || !('monthlyYear' in input)) return null
  const year = input.monthlyYear
  return typeof year === 'number' && Number.isInteger(year) ? year : null
}

function requestedRefresh(input: unknown): boolean {
  if (typeof input !== 'object' || input === null || !('refresh' in input)) return true
  return input.refresh !== false
}
const smokeRun = process.env.RED_CHEEKS_SMOKE === '1'

if (smokeRun) {
  app.setPath('userData', path.join(app.getPath('temp'), 'red-cheeks-dashboard-smoke'))
}

function progressReport(
  sender: WebContents,
  channel:
    | 'fanatics:progress'
    | 'fanatics:selling-progress'
    | 'alt:progress'
    | 'alt:selling-progress'
    | 'gixen:progress'
    | 'psa:selling-progress'
    | 'psa:progress'
): (step: LoadStep) => void {
  return (step) => {
    if (sender.isDestroyed()) return
    sender.send(channel, step)
  }
}

function userMessage(error: unknown, fallback: string): string {
  if (error instanceof UserFacingError) return error.message
  logSafe(error)
  return fallback
}

function requestedReshuffle(input: unknown): boolean {
  if (typeof input !== 'object' || input === null || !('reshuffleWatching' in input)) return false
  return input.reshuffleWatching === true
}

function registerIpc(): void {
  ipcMain.handle('connection:get', () => getConnectionState())

  ipcMain.handle('connection:save', (_event, input: unknown) => {
    try {
      const record = typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {}
      const clientId = typeof record.clientId === 'string' ? record.clientId : ''
      const clientSecret = typeof record.clientSecret === 'string' ? record.clientSecret : ''
      const spreadsheetId = parseSpreadsheetId(typeof record.spreadsheet === 'string' ? record.spreadsheet : '')
      if (!clientId.trim()) throw new UserFacingError('Enter a Google OAuth client ID.')
      if (!clientSecret.trim() && !getConnectionState().hasClientSecret) {
        throw new UserFacingError('Enter a Google OAuth client secret.')
      }
      if (!spreadsheetId) throw new UserFacingError('Enter a Google Sheets URL or spreadsheet ID.')
      saveConnection({ clientId, clientSecret, spreadsheetId })
      clearSheetCache()
      return { ok: true as const }
    } catch (error) {
      return { ok: false as const, message: userMessage(error, 'The connection could not be saved.') }
    }
  })

  ipcMain.handle('connection:sign-in', async () => {
    try {
      await signIn()
      return { ok: true as const }
    } catch (error) {
      return { ok: false as const, message: userMessage(error, 'Google sign-in failed.') }
    }
  })

  ipcMain.handle('connection:sign-out', () => {
    clearRefreshToken()
    clearSheetCache()
    return { ok: true as const }
  })

  ipcMain.handle('connection:clear', () => {
    clearConnection()
    clearSheetCache()
    return { ok: true as const }
  })

  ipcMain.handle('fanatics:session', () => ({ signedIn: hasStoredFanaticsSession() }))

  ipcMain.handle('fanatics:board', async (event, input: unknown) => {
    try {
      return await fanaticsBoard(requestedRefresh(input), requestedReshuffle(input), progressReport(event.sender, 'fanatics:progress'))
    } catch (error) {
      return { status: 'error' as const, message: userMessage(error, 'Fanatics Collect could not be read.') }
    }
  })

  ipcMain.handle('fanatics:sign-in', async (event) => {
    try {
      await signInToFanatics(progressReport(event.sender, 'fanatics:progress'))
      return { ok: true as const }
    } catch (error) {
      return { ok: false as const, message: userMessage(error, 'Fanatics sign-in failed.') }
    }
  })

  ipcMain.handle('fanatics:sign-out', async () => {
    try {
      await signOutOfFanatics()
      return { ok: true as const }
    } catch (error) {
      return { ok: false as const, message: userMessage(error, 'Fanatics sign-out failed.') }
    }
  })

  ipcMain.handle('fanatics:update', async (_event, input: unknown) => {
    try {
      return await updateFanaticsItem(parseFanaticsUpdate(input))
    } catch (error) {
      return { status: 'error' as const, message: userMessage(error, 'That bid could not be updated.') }
    }
  })

  ipcMain.handle('fanatics:watch', async (_event, input: unknown) => {
    try {
      const watch = parseFanaticsWatch(input)
      return await toggleFanaticsWatch(watch.id, watch.watching)
    } catch (error) {
      return { status: 'error' as const, message: userMessage(error, 'That lot could not be updated on Fanatics.') }
    }
  })

  ipcMain.handle('fanatics:selling', async (event, input: unknown) => {
    try {
      return await sellingBoard(requestedRefresh(input), progressReport(event.sender, 'fanatics:selling-progress'))
    } catch (error) {
      return { status: 'error' as const, message: userMessage(error, 'Fanatics Collect could not be read.') }
    }
  })

  ipcMain.handle('fanatics:open', async (_event, url: unknown) => {
    try {
      await openFanaticsListing(typeof url === 'string' ? url : '')
      return { ok: true as const }
    } catch (error) {
      return { ok: false as const, message: userMessage(error, 'That Fanatics listing could not be opened.') }
    }
  })

  ipcMain.handle('fanatics:open-item', async (_event, input: unknown) => {
    try {
      const item = parseFanaticsItemOpen(input)
      if (!item.certNumber) {
        await openFanaticsListing(item.url)
        return { ok: false as const, message: 'This lot has no cert ID for Card Ladder and Alt.' }
      }
      const failures: string[] = []
      const cardLadderTab = await openCardLadderCertPage(item.certNumber, item.grader).catch((error: unknown) => {
        failures.push(userMessage(error, 'The Card Ladder cert page could not be opened.'))
        return null
      })
      await openAltCertPage(item.certNumber).catch((error: unknown) => {
        failures.push(userMessage(error, 'The Alt cert page could not be opened.'))
      })
      await openFanaticsListing(item.url).catch((error: unknown) => {
        failures.push(userMessage(error, 'That Fanatics listing could not be opened.'))
      })
      if (cardLadderTab) {
        await focusChromeTab(fanaticsChromeSite, cardLadderTab).catch((error: unknown) => {
          logSafe(error)
        })
      }
      if (failures.length > 0) return { ok: false as const, message: failures.join(' ') }
      return { ok: true as const }
    } catch (error) {
      return { ok: false as const, message: userMessage(error, 'That Fanatics listing could not be opened.') }
    }
  })

  ipcMain.handle('cardladder:connection', () => cardLadderConnection())

  ipcMain.handle('cardladder:save', (_event, input: unknown) => {
    try {
      const record = typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {}
      saveCardLadderLogin({
        email: typeof record.email === 'string' ? record.email : '',
        password: typeof record.password === 'string' ? record.password : ''
      })
      return { ok: true as const }
    } catch (error) {
      return { ok: false as const, message: userMessage(error, 'Card Ladder login could not be saved.') }
    }
  })

  ipcMain.handle('cardladder:clear', async () => {
    try {
      await clearCardLadderLogin()
      return { ok: true as const }
    } catch (error) {
      return { ok: false as const, message: userMessage(error, 'Card Ladder login could not be cleared.') }
    }
  })

  ipcMain.handle('alt:session', () => ({ signedIn: hasStoredAltSession() }))

  ipcMain.handle('alt:board', async (event, input: unknown) => {
    try {
      return await altBoard(requestedRefresh(input), requestedReshuffle(input), progressReport(event.sender, 'alt:progress'))
    } catch (error) {
      return { status: 'error' as const, message: userMessage(error, 'Alt could not be read.') }
    }
  })

  ipcMain.handle('alt:sign-in', async (event) => {
    try {
      await signInToAlt(progressReport(event.sender, 'alt:progress'))
      return { ok: true as const }
    } catch (error) {
      return { ok: false as const, message: userMessage(error, 'Alt sign-in failed.') }
    }
  })

  ipcMain.handle('alt:sign-out', async () => {
    try {
      await signOutOfAlt()
      return { ok: true as const }
    } catch (error) {
      return { ok: false as const, message: userMessage(error, 'Alt sign-out failed.') }
    }
  })

  ipcMain.handle('alt:update', async (_event, input: unknown) => {
    try {
      return await updateAltItem(parseAltUpdate(input))
    } catch (error) {
      return { status: 'error' as const, message: userMessage(error, 'That bid could not be updated.') }
    }
  })

  ipcMain.handle('alt:selling', async (event, input: unknown) => {
    try {
      return await altSellingBoard(requestedRefresh(input), progressReport(event.sender, 'alt:selling-progress'))
    } catch (error) {
      return { status: 'error' as const, message: userMessage(error, 'Alt could not be read.') }
    }
  })

  ipcMain.handle('alt:watch', async (_event, input: unknown) => {
    try {
      const watch = parseAltWatch(input)
      return await toggleAltWatch(watch.id, watch.watching)
    } catch (error) {
      return { status: 'error' as const, message: userMessage(error, 'That lot could not be updated on Alt.') }
    }
  })

  ipcMain.handle('alt:open', async (_event, url: unknown) => {
    try {
      await openAltListing(typeof url === 'string' ? url : '')
      return { ok: true as const }
    } catch (error) {
      return { ok: false as const, message: userMessage(error, 'That Alt listing could not be opened.') }
    }
  })

  ipcMain.handle('alt:open-item', async (_event, input: unknown) => {
    try {
      const item = parseAltItemOpen(input)
      const cert = await resolveAltListingCert(item.url)
      if (!cert) {
        await openAltListingBesideResearch(item.url)
        return { ok: false as const, message: 'This lot has no cert ID for Card Ladder and Alt.' }
      }
      const failures: string[] = []
      const cardLadderTab = await openCardLadderCertPage(cert.certNumber, cert.grader).catch((error: unknown) => {
        failures.push(userMessage(error, 'The Card Ladder cert page could not be opened.'))
        return null
      })
      await openAltCertPage(cert.certNumber).catch((error: unknown) => {
        failures.push(userMessage(error, 'The Alt cert page could not be opened.'))
      })
      await openAltListingBesideResearch(item.url).catch((error: unknown) => {
        failures.push(userMessage(error, 'That Alt listing could not be opened.'))
      })
      if (cardLadderTab) {
        await focusChromeTab(fanaticsChromeSite, cardLadderTab).catch((error: unknown) => {
          logSafe(error)
        })
      }
      if (failures.length > 0) return { ok: false as const, message: failures.join(' ') }
      return { ok: true as const }
    } catch (error) {
      return { ok: false as const, message: userMessage(error, 'That Alt listing could not be opened.') }
    }
  })

  ipcMain.handle('gixen:session', () => getGixenConnectionState())

  ipcMain.handle('gixen:board', async (event, input: unknown) => {
    try {
      return await ebayAuctionsBoard(requestedRefresh(input), progressReport(event.sender, 'gixen:progress'))
    } catch (error) {
      return { status: 'error' as const, message: userMessage(error, 'Gixen could not be read.') }
    }
  })

  ipcMain.handle('gixen:refresh-watchlist', async () => {
    try {
      return await refreshEbayWatchlist()
    } catch (error) {
      return { status: 'error' as const, message: userMessage(error, 'The eBay watchlist could not be refreshed.') }
    }
  })

  ipcMain.handle('gixen:save', (_event, input: unknown) => {
    try {
      if (typeof input !== 'object' || input === null) throw new UserFacingError('Enter your Gixen username and password.')
      const record = input as { username?: unknown; password?: unknown }
      saveGixenConnection({
        username: typeof record.username === 'string' ? record.username : '',
        password: typeof record.password === 'string' ? record.password : ''
      })
      return { ok: true as const }
    } catch (error) {
      return { ok: false as const, message: userMessage(error, 'Gixen credentials could not be saved.') }
    }
  })

  ipcMain.handle('gixen:sign-in', async (event) => {
    try {
      await signInToGixen(progressReport(event.sender, 'gixen:progress'))
      return { ok: true as const }
    } catch (error) {
      return { ok: false as const, message: userMessage(error, 'Gixen sign-in failed.') }
    }
  })

  ipcMain.handle('gixen:sign-out', async () => {
    try {
      await signOutOfGixen()
      return { ok: true as const }
    } catch (error) {
      return { ok: false as const, message: userMessage(error, 'Gixen sign-out failed.') }
    }
  })

  ipcMain.handle('gixen:update', async (_event, input: unknown) => {
    try {
      return await updateEbaySnipe(input)
    } catch (error) {
      return { status: 'error' as const, message: userMessage(error, 'That snipe could not be updated.') }
    }
  })

  ipcMain.handle('gixen:create', async (_event, input: unknown) => {
    try {
      return await createEbaySnipe(input)
    } catch (error) {
      return { status: 'error' as const, message: userMessage(error, 'That watchlist item could not be scheduled.') }
    }
  })

  ipcMain.handle('gixen:delete', async (_event, input: unknown) => {
    try {
      return await deleteEbaySnipe(input)
    } catch (error) {
      return { status: 'error' as const, message: userMessage(error, 'That snipe could not be deleted.') }
    }
  })

  ipcMain.handle('gixen:purge', async () => {
    try {
      return await purgeOldEbaySnipes()
    } catch (error) {
      return { status: 'error' as const, message: userMessage(error, 'Ended auctions could not be cleaned on Gixen.') }
    }
  })

  ipcMain.handle('gixen:open', async (_event, url: unknown) => {
    try {
      await openEbayListing(typeof url === 'string' ? url : '')
      return { ok: true as const }
    } catch (error) {
      return { ok: false as const, message: userMessage(error, 'That eBay listing could not be opened.') }
    }
  })

  ipcMain.handle('psa:session', () => ({ signedIn: hasStoredPsaSession() }))

  ipcMain.handle('psa:sign-in', async (event) => {
    try {
      await signInToPsa(progressReport(event.sender, 'psa:progress'))
      return { ok: true as const }
    } catch (error) {
      return { ok: false as const, message: userMessage(error, 'PSA Vault sign-in failed.') }
    }
  })

  ipcMain.handle('psa:sign-out', async () => {
    try {
      await signOutOfPsa()
      return { ok: true as const }
    } catch (error) {
      return { ok: false as const, message: userMessage(error, 'PSA Vault sign-out failed.') }
    }
  })

  ipcMain.handle('psa:selling', async (event, input: unknown) => {
    try {
      return await psaSellingBoard(requestedRefresh(input), progressReport(event.sender, 'psa:selling-progress'))
    } catch (error) {
      return { status: 'error' as const, message: userMessage(error, 'PSA Vault could not be read.') }
    }
  })

  ipcMain.handle('psa:update', async (_event, input: unknown) => {
    try {
      return await updatePsaItem(parsePsaUpdate(input))
    } catch (error) {
      return { status: 'error' as const, message: userMessage(error, 'That card could not be updated.') }
    }
  })

  ipcMain.handle('psa:open', async (_event, url: unknown) => {
    try {
      await openPsaListing(typeof url === 'string' ? url : '')
      return { ok: true as const }
    } catch (error) {
      return { ok: false as const, message: userMessage(error, 'That PSA Vault card could not be opened.') }
    }
  })

  ipcMain.handle('psa:open-item', async (_event, input: unknown) => {
    try {
      const item = parsePsaItemOpen(input)
      const psaTab = await openPsaListing(item.url)
      if (!item.certNumber) {
        return { ok: false as const, message: 'This card has no cert ID for Card Ladder and Alt.' }
      }
      const failures: string[] = []
      await openCardLadderCertPage(item.certNumber, item.grader).catch((error: unknown) => {
        failures.push(userMessage(error, 'The Card Ladder cert page could not be opened.'))
      })
      await openAltCertPage(item.certNumber).catch((error: unknown) => {
        failures.push(userMessage(error, 'The Alt cert page could not be opened.'))
      })
      if (psaTab) {
        await focusChromeTab(fanaticsChromeSite, psaTab).catch((error: unknown) => {
          logSafe(error)
        })
      }
      if (failures.length > 0) return { ok: false as const, message: failures.join(' ') }
      return { ok: true as const }
    } catch (error) {
      return { ok: false as const, message: userMessage(error, 'That PSA Vault card could not be opened.') }
    }
  })

  ipcMain.handle('psa:open-ebay', async (_event, url: unknown) => {
    try {
      const target = typeof url === 'string' ? url.trim() : ''
      if (!isPsaEbayUrl(target)) throw new UserFacingError('That eBay listing could not be opened.')
      await shell.openExternal(target)
      return { ok: true as const }
    } catch (error) {
      return { ok: false as const, message: userMessage(error, 'That eBay listing could not be opened.') }
    }
  })

  ipcMain.handle('comps:connection', () => ({ hasApiKey: hasCompsApiKey() }))

  ipcMain.handle('comps:save', async (_event, input: unknown) => {
    try {
      const record = typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {}
      const apiKey = typeof record.apiKey === 'string' ? record.apiKey.trim() : ''
      if (!apiKey) throw new UserFacingError('Enter a Comps API key.')
      await checkCompsApiKey(apiKey)
      saveCompsApiKey(apiKey)
      clearCompsRefreshError()
      return { ok: true as const, snapshot: await refreshPsaCompsAfterKeyChange() }
    } catch (error) {
      return { ok: false as const, message: userMessage(error, 'Comps API key could not be saved.') }
    }
  })

  ipcMain.handle('comps:clear', async () => {
    try {
      clearCompsApiKey()
      clearCompsRefreshError()
      return { ok: true as const, snapshot: await refreshPsaCompsAfterKeyChange() }
    } catch (error) {
      return { ok: false as const, message: userMessage(error, 'Comps API key could not be removed.') }
    }
  })

  ipcMain.handle('ebay:connection', () => ({
    ...getEbayConnectionState(),
    callbackUrl: EBAY_OAUTH_CALLBACK
  }))

  ipcMain.handle('ebay:save', (_event, input: unknown) => {
    try {
      const record = typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {}
      saveEbayConnection({
        clientId: typeof record.clientId === 'string' ? record.clientId : '',
        clientSecret: typeof record.clientSecret === 'string' ? record.clientSecret : '',
        ruName: typeof record.ruName === 'string' ? record.ruName : ''
      })
      return { ok: true as const }
    } catch (error) {
      return { ok: false as const, message: userMessage(error, 'eBay API settings could not be saved.') }
    }
  })

  ipcMain.handle('ebay:sign-in', async () => {
    try {
      await signInToEbay()
      return { ok: true as const }
    } catch (error) {
      return { ok: false as const, message: userMessage(error, 'eBay sign-in failed.') }
    }
  })

  ipcMain.handle('ebay:sign-out', () => {
    try {
      signOutOfEbay()
      return { ok: true as const }
    } catch (error) {
      return { ok: false as const, message: userMessage(error, 'eBay sign-out failed.') }
    }
  })

  ipcMain.handle('ebay:clear', () => {
    try {
      clearEbayConnection()
      return { ok: true as const }
    } catch (error) {
      return { ok: false as const, message: userMessage(error, 'eBay settings could not be cleared.') }
    }
  })

  setPsaSellingLikesListener((snapshot: PsaSellingSnapshot) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send('psa:selling-updated', snapshot)
    }
  })

  ipcMain.handle('overview:get', async (_event, input: unknown) => {
    try {
      const secrets = getSecrets()
      if (!secrets.spreadsheetId) {
        throw new UserFacingError('Add a spreadsheet before reading the sheet.')
      }
      const refresh = requestedRefresh(input)
      if (refresh || !sheetCache || sheetCache.spreadsheetId !== secrets.spreadsheetId) {
        let accessToken: string
        try {
          accessToken = await getAccessToken()
        } catch (error) {
          if (error instanceof UserFacingError && error.message === 'Sign in again to read the spreadsheet.') {
            clearRefreshToken()
            clearSheetCache()
          }
          throw error
        }
        const workbook = await readWorkbook(accessToken, secrets.spreadsheetId)
        sheetCache = { spreadsheetId: secrets.spreadsheetId, ...workbook }
      }
      const today = new Date().getFullYear()
      return homeOverviewForSheet(
        sheetCache.overall,
        sheetCache.allMonths,
        sheetCache.monthSheets,
        requestedYear(input),
        requestedMonthlyYear(input),
        today
      )
    } catch (error) {
      return { status: 'error' as const, message: userMessage(error, 'The spreadsheet could not be read.') }
    }
  })

  ipcMain.handle('inventory:get', async () => {
    try {
      return await getInventoryOverview()
    } catch (error) {
      logSafe(error)
      return {
        total: null,
        psaVault: null,
        fanaticsVault: null,
        fanaticsCash: null,
        altVault: null,
        physical: null,
        updatedAt: {
          psaVault: 0,
          fanaticsVault: 0,
          fanaticsCash: 0,
          altVault: 0,
          physical: 0
        }
      }
    }
  })

  ipcMain.handle('inventory:physical', (_event, input: unknown) => {
    try {
      const { value } = parsePhysicalUpdate(input)
      return updatePhysicalInventory(value)
    } catch (error) {
      logSafe(error)
      throw error
    }
  })
}

async function waitForText(win: BrowserWindow, expected: string): Promise<boolean> {
  const started = Date.now()
  while (Date.now() - started < 5_000) {
    const text = await win.webContents.executeJavaScript('document.body.innerText')
    if (typeof text === 'string' && text.includes(expected)) return true
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  return false
}

async function runSmoke(win: BrowserWindow): Promise<void> {
  const ready = await waitForText(win, 'Connect Google Sheets API')
  const bridge = await win.webContents.executeJavaScript('typeof window.redCheeks?.getYearlyOverview')
  const checks = [ready, bridge === 'function']

  await win.webContents.executeJavaScript(`
    [...document.querySelectorAll('button')].find((button) => button.textContent === 'Edit Connections').click()
  `)
  checks.push(await waitForText(win, 'Google Sheets API'))

  await win.webContents.executeJavaScript(`
    document.querySelector('#client-id').value = ''
    document.querySelector('#client-secret').value = 'desktop-secret'
    document.querySelector('#spreadsheet').value = 'https://docs.google.com/spreadsheets/d/abc123_XYZ-long/edit'
    document.querySelector('#client-id').dispatchEvent(new Event('input'))
    document.querySelector('#client-secret').dispatchEvent(new Event('input'))
    document.querySelector('#spreadsheet').dispatchEvent(new Event('input'))
    ;[...document.querySelectorAll('#connection-google button')].find((button) => button.textContent === 'Save').click()
  `)
  checks.push(await waitForText(win, 'Enter a Google OAuth client ID.'))

  await win.webContents.executeJavaScript(`
    document.querySelector('#client-id').value = 'desktop-client'
    document.querySelector('#client-secret').value = 'desktop-secret'
    document.querySelector('#spreadsheet').value = 'not a url'
    document.querySelector('#client-id').dispatchEvent(new Event('input'))
    document.querySelector('#client-secret').dispatchEvent(new Event('input'))
    document.querySelector('#spreadsheet').dispatchEvent(new Event('input'))
    ;[...document.querySelectorAll('#connection-google button')].find((button) => button.textContent === 'Save').click()
  `)
  checks.push(await waitForText(win, 'Enter a Google Sheets URL or spreadsheet ID.'))

  await win.webContents.executeJavaScript(`
    document.querySelector('#client-id').value = 'desktop-client'
    document.querySelector('#client-secret').value = 'desktop-secret'
    document.querySelector('#spreadsheet').value = 'https://docs.google.com/spreadsheets/d/abc123_XYZ-long/edit'
    document.querySelector('#client-id').dispatchEvent(new Event('input'))
    document.querySelector('#client-secret').dispatchEvent(new Event('input'))
    document.querySelector('#spreadsheet').dispatchEvent(new Event('input'))
    ;[...document.querySelectorAll('#connection-google button')].find((button) => button.textContent === 'Save').click()
  `)
  checks.push(await waitForText(win, 'Saved.'))

  await win.webContents.executeJavaScript(`
    [...document.querySelectorAll('button')].find((button) => button.textContent === 'Close').click()
    ;[...document.querySelectorAll('nav button')].find((button) => button.textContent === 'Fanatics Auctions').click()
  `)
  checks.push(await waitForText(win, 'Connect Fanatics'))

  await win.webContents.executeJavaScript(`
    [...document.querySelectorAll('button')].find((button) => button.textContent === 'Connect Cardladder').click()
  `)
  checks.push(await waitForText(win, 'Cardladder is not connected'))
  checks.push(
    await win.webContents.executeJavaScript(`
      (() => {
        const modal = document.querySelector('.connections-modal')
        const section = document.querySelector('#connection-cardladder')
        if (!(modal instanceof HTMLElement) || !(section instanceof HTMLElement)) return false
        const modalBox = modal.getBoundingClientRect()
        const sectionBox = section.getBoundingClientRect()
        return sectionBox.top >= modalBox.top - 4 && sectionBox.top < modalBox.top + 96
      })()
    `)
  )

  await win.webContents.executeJavaScript(`
    [...document.querySelectorAll('button')].find((button) => button.textContent === 'Close').click()
    ;[...document.querySelectorAll('nav button')].find((button) => button.textContent === 'Alt Auctions').click()
  `)
  checks.push(await waitForText(win, 'Connect Alt'))

  await win.webContents.executeJavaScript(`
    [...document.querySelectorAll('nav button')].find((button) => button.textContent === 'Fanatics Selling').click()
  `)
  checks.push(await waitForText(win, 'Connect Fanatics'))

  await win.webContents.executeJavaScript(`
    [...document.querySelectorAll('nav button')].find((button) => button.textContent === 'Alt Selling').click()
  `)
  checks.push(await waitForText(win, 'Connect Alt'))

  await win.webContents.executeJavaScript(`
    [...document.querySelectorAll('nav button')].find((button) => button.textContent === 'eBay Auctions').click()
  `)
  checks.push(await waitForText(win, 'Connect Gixen'))

  await win.webContents.executeJavaScript(`
    [...document.querySelectorAll('nav button')].find((button) => button.textContent === 'PSA Selling').click()
  `)
  checks.push(await waitForText(win, 'Connect PSA Vault'))

  await win.webContents.executeJavaScript(`
    [...document.querySelectorAll('nav button')].find((button) => button.textContent === 'Tools').click()
  `)
  checks.push(await waitForText(win, 'Alt Shipping Calculator'))

  const text = await win.webContents.executeJavaScript('document.body.innerText')
  console.log(text)
  console.log(`bridge:${bridge}`)
  app.exit(checks.every(Boolean) ? 0 : 1)
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1100,
    height: 760,
    minWidth: 860,
    minHeight: 640,
    show: false,
    title: 'Red Cheeks',
    backgroundColor: '#f3eee6',
    webPreferences: {
      preload: path.join(dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

  if (smokeRun) {
    win.webContents.once('did-finish-load', () => {
      void runSmoke(win)
    })
  } else {
    win.once('ready-to-show', () => win.show())
  }

  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void win.loadFile(path.join(dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(() => {
  registerIpc()
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
