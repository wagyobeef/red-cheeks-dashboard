import { app, safeStorage } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { UserFacingError } from './errors'

type Persisted = {
  clientId?: string
  clientSecretEncrypted?: string
  ruName?: string
  refreshTokenEncrypted?: string
  accessTokenEncrypted?: string
  accessTokenExpiresAt?: number
}

export type EbayConnectionState = {
  clientId: string
  hasClientSecret: boolean
  ruName: string
  signedIn: boolean
}

export type EbaySecrets = {
  clientId: string | null
  clientSecret: string | null
  ruName: string | null
  refreshToken: string | null
  accessToken: string | null
  accessTokenExpiresAt: number
}

function filePath(): string {
  return path.join(app.getPath('userData'), 'ebay.json')
}

function readPersisted(): Persisted {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath(), 'utf8')) as unknown
    if (typeof parsed !== 'object' || parsed === null) return {}
    return parsed as Persisted
  } catch {
    return {}
  }
}

function writePersisted(data: Persisted): void {
  const target = filePath()
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, JSON.stringify(data), { encoding: 'utf8', mode: 0o600 })
  fs.chmodSync(target, 0o600)
}

function encrypt(value: string): string {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new UserFacingError('This computer cannot encrypt saved credentials.')
  }
  return safeStorage.encryptString(value).toString('base64')
}

function decrypt(value: string | undefined): string | null {
  if (!value) return null
  try {
    return safeStorage.decryptString(Buffer.from(value, 'base64'))
  } catch {
    return null
  }
}

export function getEbayConnectionState(): EbayConnectionState {
  const data = readPersisted()
  return {
    clientId: data.clientId ?? '',
    hasClientSecret: Boolean(data.clientSecretEncrypted),
    ruName: data.ruName ?? '',
    signedIn: Boolean(data.refreshTokenEncrypted)
  }
}

export function getEbaySecrets(): EbaySecrets {
  const data = readPersisted()
  return {
    clientId: data.clientId ?? null,
    clientSecret: decrypt(data.clientSecretEncrypted),
    ruName: data.ruName ?? null,
    refreshToken: decrypt(data.refreshTokenEncrypted),
    accessToken: decrypt(data.accessTokenEncrypted),
    accessTokenExpiresAt:
      typeof data.accessTokenExpiresAt === 'number' && Number.isFinite(data.accessTokenExpiresAt)
        ? data.accessTokenExpiresAt
        : 0
  }
}

export function saveEbayConnection(input: {
  clientId: string
  clientSecret: string
  ruName: string
}): void {
  const data = readPersisted()
  const clientId = input.clientId.trim()
  const ruName = input.ruName.trim()
  if (!clientId) throw new UserFacingError('Enter an eBay App ID (Client ID).')
  if (!ruName) throw new UserFacingError('Enter your eBay RuName (OAuth redirect name).')
  const clientSecret = input.clientSecret.trim()
  if (!clientSecret && !data.clientSecretEncrypted) {
    throw new UserFacingError('Enter an eBay Cert ID (Client Secret).')
  }
  data.clientId = clientId
  data.ruName = ruName
  if (clientSecret) data.clientSecretEncrypted = encrypt(clientSecret)
  writePersisted(data)
}

export function saveEbayTokens(input: {
  refreshToken: string
  accessToken: string
  expiresInSeconds: number
}): void {
  const data = readPersisted()
  data.refreshTokenEncrypted = encrypt(input.refreshToken)
  data.accessTokenEncrypted = encrypt(input.accessToken)
  data.accessTokenExpiresAt = Date.now() + Math.max(60, input.expiresInSeconds - 60) * 1000
  writePersisted(data)
}

export function saveEbayAccessToken(accessToken: string, expiresInSeconds: number): void {
  const data = readPersisted()
  data.accessTokenEncrypted = encrypt(accessToken)
  data.accessTokenExpiresAt = Date.now() + Math.max(60, expiresInSeconds - 60) * 1000
  writePersisted(data)
}

export function clearEbayTokens(): void {
  const data = readPersisted()
  delete data.refreshTokenEncrypted
  delete data.accessTokenEncrypted
  delete data.accessTokenExpiresAt
  writePersisted(data)
}

export function clearEbayConnection(): void {
  writePersisted({})
}
