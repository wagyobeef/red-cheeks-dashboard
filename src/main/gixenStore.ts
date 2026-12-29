import { app, safeStorage } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { UserFacingError } from './errors'

type Persisted = {
  username?: string
  passwordEncrypted?: string
}

export type GixenConnectionState = {
  username: string
  hasPassword: boolean
  signedIn: boolean
}

function filePath(): string {
  return path.join(app.getPath('userData'), 'gixen.json')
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

export function getGixenConnectionState(): GixenConnectionState {
  const data = readPersisted()
  const username = typeof data.username === 'string' ? data.username : ''
  const hasPassword = Boolean(data.passwordEncrypted)
  return {
    username,
    hasPassword,
    signedIn: Boolean(username && hasPassword)
  }
}

export function getGixenCredentials(): { username: string; password: string } | null {
  const data = readPersisted()
  const username = typeof data.username === 'string' ? data.username.trim() : ''
  const password = decrypt(data.passwordEncrypted)
  if (!username || !password) return null
  return { username, password }
}

export function hasStoredGixenSession(): boolean {
  return getGixenConnectionState().signedIn
}

export function saveGixenCredentials(input: { username: string; password: string }): void {
  const username = input.username.trim()
  const data = readPersisted()
  const password = input.password || decrypt(data.passwordEncrypted) || ''
  if (!username) throw new UserFacingError('Enter your Gixen username.')
  if (!password) throw new UserFacingError('Enter your Gixen password.')

  data.username = username
  if (input.password) data.passwordEncrypted = encrypt(input.password)
  writePersisted(data)
}

export function clearGixenCredentials(): void {
  try {
    fs.unlinkSync(filePath())
  } catch {
    // already gone
  }
}
