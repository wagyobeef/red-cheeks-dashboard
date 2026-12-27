import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { normalizeCertNumber, type EbayCertCache } from '../shared/ebayCert'

type Persisted = {
  certs?: Record<string, unknown>
}

function filePath(): string {
  return path.join(app.getPath('userData'), 'ebay-certs.json')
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

export function readEbayCertCache(): EbayCertCache {
  const certs = readPersisted().certs ?? {}
  const parsed: EbayCertCache = {}
  for (const [id, value] of Object.entries(certs)) {
    if (!/^\d{9,}$/.test(id)) continue
    if (value === null) {
      parsed[id] = null
      continue
    }
    const cert = normalizeCertNumber(typeof value === 'string' ? value : null)
    if (cert) parsed[id] = cert
  }
  return parsed
}

export function saveEbayCertCache(entries: EbayCertCache): void {
  const data = readPersisted()
  data.certs = { ...readEbayCertCache(), ...entries }
  writePersisted(data)
}
