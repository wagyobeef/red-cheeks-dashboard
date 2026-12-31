import { contextBridge, ipcRenderer } from 'electron'
import type { HomeOverview } from '../shared/aggregate'
import type { ConnectionState } from '../shared/connection'
import type { AltPlacement, AltSnapshot } from '../shared/alt'
import type { BidPlacement, FanaticsSnapshot, LoadStep } from '../shared/fanatics'
import type { AltSellingSnapshot } from '../shared/altSelling'
import type { SellingSnapshot } from '../shared/fanaticsSelling'
import type { InventoryOverview } from '../shared/inventory'
import type { PsaSellingSnapshot } from '../shared/psaSelling'
import type { EbayAuctionsSnapshot } from '../shared/ebayAuctions'

export type ActionResult = { ok: true } | { ok: false; message: string }

const api = {
  getConnection: (): Promise<ConnectionState> => ipcRenderer.invoke('connection:get'),
  saveConnection: (input: { clientId: string; clientSecret: string; spreadsheet: string }): Promise<ActionResult> =>
    ipcRenderer.invoke('connection:save', input),
  signIn: (): Promise<ActionResult> => ipcRenderer.invoke('connection:sign-in'),
  signOut: (): Promise<ActionResult> => ipcRenderer.invoke('connection:sign-out'),
  clearConnection: (): Promise<ActionResult> => ipcRenderer.invoke('connection:clear'),
  getYearlyOverview: (input: {
    year: number | 'all' | null
    monthlyYear: number | null
    refresh: boolean
  }): Promise<HomeOverview | { status: 'error'; message: string }> => ipcRenderer.invoke('overview:get', input),
  getInventoryOverview: (): Promise<InventoryOverview> => ipcRenderer.invoke('inventory:get'),
  updatePhysicalInventory: (input: { value: number | null }): Promise<InventoryOverview> =>
    ipcRenderer.invoke('inventory:physical', input),
  getFanaticsSession: (): Promise<{ signedIn: boolean }> => ipcRenderer.invoke('fanatics:session'),
  getFanaticsBoard: (input: { refresh: boolean; reshuffleWatching: boolean }): Promise<FanaticsSnapshot> =>
    ipcRenderer.invoke('fanatics:board', input),
  signInToFanatics: (): Promise<ActionResult> => ipcRenderer.invoke('fanatics:sign-in'),
  signOutOfFanatics: (): Promise<ActionResult> => ipcRenderer.invoke('fanatics:sign-out'),
  updateFanaticsItem: (input: {
    id: string
    marketPrice: number | null
    placement: BidPlacement
  }): Promise<FanaticsSnapshot> => ipcRenderer.invoke('fanatics:update', input),
  toggleFanaticsWatch: (input: { id: string; watching: boolean }): Promise<FanaticsSnapshot> =>
    ipcRenderer.invoke('fanatics:watch', input),
  openFanaticsListing: (url: string): Promise<ActionResult> => ipcRenderer.invoke('fanatics:open', url),
  openFanaticsItemPages: (input: {
    url: string
    certNumber: string | null
    grader: string | null
  }): Promise<ActionResult> => ipcRenderer.invoke('fanatics:open-item', input),
  getCardLadderConnection: (): Promise<{ email: string; hasPassword: boolean }> =>
    ipcRenderer.invoke('cardladder:connection'),
  saveCardLadderConnection: (input: { email: string; password: string }): Promise<ActionResult> =>
    ipcRenderer.invoke('cardladder:save', input),
  clearCardLadderConnection: (): Promise<ActionResult> => ipcRenderer.invoke('cardladder:clear'),
  getFanaticsSelling: (input: { refresh: boolean }): Promise<SellingSnapshot> => ipcRenderer.invoke('fanatics:selling', input),
  onFanaticsProgress: (listener: (step: LoadStep) => void): (() => void) => {
    const handler = (_event: unknown, payload: unknown): void => {
      if (typeof payload !== 'object' || payload === null) return
      const record = payload as { id?: unknown; label?: unknown }
      if (typeof record.id !== 'string' || typeof record.label !== 'string' || !record.id || !record.label) return
      listener({ id: record.id, label: record.label })
    }
    ipcRenderer.on('fanatics:progress', handler)
    return () => ipcRenderer.removeListener('fanatics:progress', handler)
  },
  getAltSession: (): Promise<{ signedIn: boolean }> => ipcRenderer.invoke('alt:session'),
  getAltBoard: (input: { refresh: boolean; reshuffleWatching: boolean }): Promise<AltSnapshot> =>
    ipcRenderer.invoke('alt:board', input),
  signInToAlt: (): Promise<ActionResult> => ipcRenderer.invoke('alt:sign-in'),
  signOutOfAlt: (): Promise<ActionResult> => ipcRenderer.invoke('alt:sign-out'),
  updateAltItem: (input: { id: string; marketPrice: number | null; placement: AltPlacement }): Promise<AltSnapshot> =>
    ipcRenderer.invoke('alt:update', input),
  toggleAltWatch: (input: { id: string; watching: boolean }): Promise<AltSnapshot> => ipcRenderer.invoke('alt:watch', input),
  getAltSelling: (input: { refresh: boolean }): Promise<AltSellingSnapshot> => ipcRenderer.invoke('alt:selling', input),
  openAltListing: (url: string): Promise<ActionResult> => ipcRenderer.invoke('alt:open', url),
  openAltItemPages: (input: { url: string }): Promise<ActionResult> => ipcRenderer.invoke('alt:open-item', input),
  onAltProgress: (listener: (step: LoadStep) => void): (() => void) => {
    const handler = (_event: unknown, payload: unknown): void => {
      if (typeof payload !== 'object' || payload === null) return
      const record = payload as { id?: unknown; label?: unknown }
      if (typeof record.id !== 'string' || typeof record.label !== 'string' || !record.id || !record.label) return
      listener({ id: record.id, label: record.label })
    }
    ipcRenderer.on('alt:progress', handler)
    return () => ipcRenderer.removeListener('alt:progress', handler)
  },
  onAltSellingProgress: (listener: (step: LoadStep) => void): (() => void) => {
    const handler = (_event: unknown, payload: unknown): void => {
      if (typeof payload !== 'object' || payload === null) return
      const record = payload as { id?: unknown; label?: unknown }
      if (typeof record.id !== 'string' || typeof record.label !== 'string' || !record.id || !record.label) return
      listener({ id: record.id, label: record.label })
    }
    ipcRenderer.on('alt:selling-progress', handler)
    return () => ipcRenderer.removeListener('alt:selling-progress', handler)
  },
  onFanaticsSellingProgress: (listener: (step: LoadStep) => void): (() => void) => {
    const handler = (_event: unknown, payload: unknown): void => {
      if (typeof payload !== 'object' || payload === null) return
      const record = payload as { id?: unknown; label?: unknown }
      if (typeof record.id !== 'string' || typeof record.label !== 'string' || !record.id || !record.label) return
      listener({ id: record.id, label: record.label })
    }
    ipcRenderer.on('fanatics:selling-progress', handler)
    return () => ipcRenderer.removeListener('fanatics:selling-progress', handler)
  },
  getGixenSession: (): Promise<{ username: string; hasPassword: boolean; signedIn: boolean }> =>
    ipcRenderer.invoke('gixen:session'),
  getEbayAuctionsBoard: (input: { refresh: boolean }): Promise<EbayAuctionsSnapshot> =>
    ipcRenderer.invoke('gixen:board', input),
  refreshEbayWatchlist: (): Promise<EbayAuctionsSnapshot> => ipcRenderer.invoke('gixen:refresh-watchlist'),
  saveGixenConnection: (input: { username: string; password: string }): Promise<ActionResult> =>
    ipcRenderer.invoke('gixen:save', input),
  signInToGixen: (): Promise<ActionResult> => ipcRenderer.invoke('gixen:sign-in'),
  signOutOfGixen: (): Promise<ActionResult> => ipcRenderer.invoke('gixen:sign-out'),
  updateEbaySnipe: (input: { id: string; scheduledBid: number }): Promise<EbayAuctionsSnapshot> =>
    ipcRenderer.invoke('gixen:update', input),
  createEbaySnipe: (input: { id: string; scheduledBid: number }): Promise<EbayAuctionsSnapshot> =>
    ipcRenderer.invoke('gixen:create', input),
  deleteEbaySnipe: (input: { id: string }): Promise<EbayAuctionsSnapshot> => ipcRenderer.invoke('gixen:delete', input),
  purgeOldEbaySnipes: (): Promise<EbayAuctionsSnapshot> => ipcRenderer.invoke('gixen:purge'),
  openEbayAuctionListing: (url: string): Promise<ActionResult> => ipcRenderer.invoke('gixen:open', url),
  onEbayAuctionsProgress: (listener: (step: LoadStep) => void): (() => void) => {
    const handler = (_event: unknown, payload: unknown): void => {
      if (typeof payload !== 'object' || payload === null) return
      const record = payload as { id?: unknown; label?: unknown }
      if (typeof record.id !== 'string' || typeof record.label !== 'string' || !record.id || !record.label) return
      listener({ id: record.id, label: record.label })
    }
    ipcRenderer.on('gixen:progress', handler)
    return () => ipcRenderer.removeListener('gixen:progress', handler)
  },
  getPsaSession: (): Promise<{ signedIn: boolean }> => ipcRenderer.invoke('psa:session'),
  signInToPsa: (): Promise<ActionResult> => ipcRenderer.invoke('psa:sign-in'),
  signOutOfPsa: (): Promise<ActionResult> => ipcRenderer.invoke('psa:sign-out'),
  getPsaSelling: (input: { refresh: boolean }): Promise<PsaSellingSnapshot> => ipcRenderer.invoke('psa:selling', input),
  updatePsaItem: (input: { id: string; purchasePrice: number | null }): Promise<PsaSellingSnapshot> =>
    ipcRenderer.invoke('psa:update', input),
  openPsaListing: (url: string): Promise<ActionResult> => ipcRenderer.invoke('psa:open', url),
  openPsaItemPages: (input: {
    url: string
    certNumber: string | null
    grader: string | null
  }): Promise<ActionResult> => ipcRenderer.invoke('psa:open-item', input),
  openPsaEbayListing: (url: string): Promise<ActionResult> => ipcRenderer.invoke('psa:open-ebay', url),
  getCompsConnection: (): Promise<{ hasApiKey: boolean }> => ipcRenderer.invoke('comps:connection'),
  saveCompsApiKey: (
    input: { apiKey: string }
  ): Promise<ActionResult & { snapshot?: PsaSellingSnapshot }> => ipcRenderer.invoke('comps:save', input),
  clearCompsApiKey: (): Promise<ActionResult & { snapshot?: PsaSellingSnapshot }> => ipcRenderer.invoke('comps:clear'),
  getEbayConnection: (): Promise<{
    clientId: string
    hasClientSecret: boolean
    ruName: string
    signedIn: boolean
    callbackUrl: string
  }> => ipcRenderer.invoke('ebay:connection'),
  saveEbayConnection: (input: {
    clientId: string
    clientSecret: string
    ruName: string
  }): Promise<ActionResult> => ipcRenderer.invoke('ebay:save', input),
  signInToEbay: (): Promise<ActionResult> => ipcRenderer.invoke('ebay:sign-in'),
  signOutOfEbay: (): Promise<ActionResult> => ipcRenderer.invoke('ebay:sign-out'),
  clearEbayConnection: (): Promise<ActionResult> => ipcRenderer.invoke('ebay:clear'),
  onPsaProgress: (listener: (step: LoadStep) => void): (() => void) => {
    const handler = (_event: unknown, payload: unknown): void => {
      if (typeof payload !== 'object' || payload === null) return
      const record = payload as { id?: unknown; label?: unknown }
      if (typeof record.id !== 'string' || typeof record.label !== 'string' || !record.id || !record.label) return
      listener({ id: record.id, label: record.label })
    }
    ipcRenderer.on('psa:progress', handler)
    return () => ipcRenderer.removeListener('psa:progress', handler)
  },
  onPsaSellingProgress: (listener: (step: LoadStep) => void): (() => void) => {
    const handler = (_event: unknown, payload: unknown): void => {
      if (typeof payload !== 'object' || payload === null) return
      const record = payload as { id?: unknown; label?: unknown }
      if (typeof record.id !== 'string' || typeof record.label !== 'string' || !record.id || !record.label) return
      listener({ id: record.id, label: record.label })
    }
    ipcRenderer.on('psa:selling-progress', handler)
    return () => ipcRenderer.removeListener('psa:selling-progress', handler)
  },
  onPsaSellingUpdated: (listener: (snapshot: PsaSellingSnapshot) => void): (() => void) => {
    const handler = (_event: unknown, payload: unknown): void => {
      if (typeof payload !== 'object' || payload === null) return
      listener(payload as PsaSellingSnapshot)
    }
    ipcRenderer.on('psa:selling-updated', handler)
    return () => ipcRenderer.removeListener('psa:selling-updated', handler)
  }
}

contextBridge.exposeInMainWorld('redCheeks', api)

export type RedCheeksApi = typeof api
