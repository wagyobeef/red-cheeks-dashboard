import { app, safeStorage } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { UserFacingError } from './errors'

type Persisted = {
  email?: string
  passwordEncrypted?: string
}

export type CardLadderConnectionState = {
  email: string
  hasPassword: boolean
}

function filePath(): string {
  return path.join(app.getPath('userData'), 'cardladder.json')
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

export function getCardLadderConnectionState(): CardLadderConnectionState {
  const data = readPersisted()
  return {
    email: typeof data.email === 'string' ? data.email : '',
    hasPassword: Boolean(data.passwordEncrypted)
  }
}

export function getCardLadderCredentials(): { email: string; password: string } | null {
  const data = readPersisted()
  const email = typeof data.email === 'string' ? data.email.trim() : ''
  const password = decrypt(data.passwordEncrypted)
  if (!email || !password) return null
  return { email, password }
}

export function saveCardLadderCredentials(input: { email: string; password: string }): void {
  const email = input.email.trim()
  const existing = readPersisted()
  const password = input.password || decrypt(existing.passwordEncrypted) || ''
  if (!email) throw new UserFacingError('Enter your Card Ladder email.')
  if (!password) throw new UserFacingError('Enter your Card Ladder password.')

  writePersisted({
    email,
    passwordEncrypted: input.password ? encrypt(input.password) : existing.passwordEncrypted
  })
}

export function clearCardLadderCredentials(): void {
  try {
    fs.unlinkSync(filePath())
  } catch {
    // already gone
  }
}
