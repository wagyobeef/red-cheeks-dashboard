import { app, shell } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs'
import https from 'node:https'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { UserFacingError, logSafe } from './errors'
import {
  clearEbayTokens,
  getEbayConnectionState,
  getEbaySecrets,
  saveEbayAccessToken,
  saveEbayTokens
} from './ebayStore'

/**
 * RuName Auth Accepted URL must match this exactly (https — Chrome upgrades localhost).
 */
export const EBAY_OAUTH_CALLBACK = 'https://127.0.0.1:18765/ebay-oauth'
export const EBAY_OAUTH_PORT = 18765

const AUTH_URL = 'https://auth.ebay.com/oauth2/authorize'
const TOKEN_URL = 'https://api.ebay.com/identity/v1/oauth2/token'
/** Browse API watchCount works with the base scope on a user or application token. */
export const EBAY_OAUTH_SCOPE = 'https://api.ebay.com/oauth/api_scope'

let signInPromise: Promise<void> | null = null

function basicAuth(clientId: string, clientSecret: string): string {
  return Buffer.from(`${clientId}:${clientSecret}`, 'utf8').toString('base64')
}

function certPaths(): { key: string; cert: string } {
  const dir = path.join(app.getPath('userData'), 'ebay-oauth-certs')
  return {
    key: path.join(dir, 'key.pem'),
    cert: path.join(dir, 'cert.pem')
  }
}

function ensureLocalCert(): { key: string; cert: string } {
  const paths = certPaths()
  if (fs.existsSync(paths.key) && fs.existsSync(paths.cert)) {
    return {
      key: fs.readFileSync(paths.key, 'utf8'),
      cert: fs.readFileSync(paths.cert, 'utf8')
    }
  }
  fs.mkdirSync(path.dirname(paths.key), { recursive: true })
  const result = spawnSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-keyout',
      paths.key,
      '-out',
      paths.cert,
      '-days',
      '3650',
      '-nodes',
      '-subj',
      '/CN=127.0.0.1'
    ],
    { encoding: 'utf8' }
  )
  if (result.status !== 0 || !fs.existsSync(paths.key) || !fs.existsSync(paths.cert)) {
    throw new UserFacingError('Could not create a local HTTPS certificate for eBay sign-in.')
  }
  fs.chmodSync(paths.key, 0o600)
  fs.chmodSync(paths.cert, 0o600)
  return {
    key: fs.readFileSync(paths.key, 'utf8'),
    cert: fs.readFileSync(paths.cert, 'utf8')
  }
}

function listenFixed(server: https.Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'EADDRINUSE') {
        reject(
          new UserFacingError(
            `Port ${EBAY_OAUTH_PORT} is in use. Close whatever is using it, or finish another eBay sign-in first.`
          )
        )
        return
      }
      reject(error)
    })
    server.listen(EBAY_OAUTH_PORT, '127.0.0.1', () => resolve())
  })
}

function waitForCode(server: https.Server, expectedState: string): Promise<string> {
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (error: Error | null, code?: string) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      server.close()
      if (error) reject(error)
      else if (code) resolve(code)
      else reject(new UserFacingError('eBay did not return a sign-in code.'))
    }

    const timer = setTimeout(() => {
      finish(new UserFacingError('eBay sign-in timed out.'))
    }, 180_000)

    server.on('request', (request, response) => {
      const requestUrl = new URL(request.url ?? '/', EBAY_OAUTH_CALLBACK)
      if (requestUrl.pathname !== '/ebay-oauth') {
        response.writeHead(404)
        response.end()
        return
      }

      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      response.end(
        '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Red Cheeks</title></head><body><p>You can close this window and return to Red Cheeks.</p></body></html>'
      )

      if (requestUrl.searchParams.get('state') !== expectedState) {
        finish(new UserFacingError('eBay sign-in could not be verified. Try again.'))
        return
      }

      const oauthError = requestUrl.searchParams.get('error')
      if (oauthError === 'access_denied') {
        finish(new UserFacingError('eBay sign-in was canceled.'))
        return
      }
      if (oauthError) {
        finish(new UserFacingError('eBay sign-in failed.'))
        return
      }

      finish(null, requestUrl.searchParams.get('code') ?? undefined)
    })
  })
}

type TokenResponse = {
  access_token?: unknown
  refresh_token?: unknown
  expires_in?: unknown
  error?: unknown
  error_description?: unknown
}

async function exchangeToken(body: URLSearchParams, clientId: string, clientSecret: string): Promise<TokenResponse> {
  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basicAuth(clientId, clientSecret)}`,
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body,
    signal: AbortSignal.timeout(20_000)
  })
  const json = (await response.json().catch(() => ({}))) as TokenResponse
  if (!response.ok) {
    const detail =
      typeof json.error_description === 'string'
        ? json.error_description
        : typeof json.error === 'string'
          ? json.error
          : 'Token exchange failed.'
    throw new UserFacingError(`eBay OAuth failed: ${detail}`)
  }
  return json
}

async function runSignIn(): Promise<void> {
  const secrets = getEbaySecrets()
  if (!secrets.clientId || !secrets.clientSecret || !secrets.ruName) {
    throw new UserFacingError('Save your eBay App ID, Cert ID, and RuName before signing in.')
  }

  const tls = ensureLocalCert()
  const server = https.createServer({ key: tls.key, cert: tls.cert })
  try {
    await listenFixed(server)
    const state = crypto.randomBytes(24).toString('hex')
    // redirect_uri for eBay OAuth is the RuName value, not the localhost Accept URL.
    const authUrl = new URL(AUTH_URL)
    authUrl.searchParams.set('client_id', secrets.clientId)
    authUrl.searchParams.set('response_type', 'code')
    authUrl.searchParams.set('redirect_uri', secrets.ruName)
    authUrl.searchParams.set('scope', EBAY_OAUTH_SCOPE)
    authUrl.searchParams.set('state', state)

    // System Chrome — eBay blocks Electron's embedded browser (SORRY page).
    await shell.openExternal(authUrl.toString())
    const code = await waitForCode(server, state)
    const tokens = await exchangeToken(
      new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: secrets.ruName
      }),
      secrets.clientId,
      secrets.clientSecret
    )

    const accessToken = typeof tokens.access_token === 'string' ? tokens.access_token : ''
    const refreshToken = typeof tokens.refresh_token === 'string' ? tokens.refresh_token : ''
    const expiresIn = typeof tokens.expires_in === 'number' ? tokens.expires_in : 7200
    if (!accessToken) throw new UserFacingError('eBay did not return an access token.')
    if (!refreshToken) throw new UserFacingError('eBay did not grant offline access. Sign in again and allow access.')
    saveEbayTokens({ refreshToken, accessToken, expiresInSeconds: expiresIn })
  } catch (error) {
    if (error instanceof UserFacingError) throw error
    logSafe(error)
    throw new UserFacingError('eBay sign-in failed.')
  } finally {
    server.close()
  }
}

export function signInToEbay(): Promise<void> {
  if (signInPromise) return Promise.reject(new UserFacingError('eBay sign-in is already in progress.'))
  signInPromise = runSignIn().finally(() => {
    signInPromise = null
  })
  return signInPromise
}

export function signOutOfEbay(): void {
  clearEbayTokens()
}

export async function getEbayAccessToken(): Promise<string> {
  const secrets = getEbaySecrets()
  if (!secrets.clientId || !secrets.clientSecret || !secrets.refreshToken) {
    throw new UserFacingError('Sign in to the eBay API to refresh likes.')
  }

  if (secrets.accessToken && secrets.accessTokenExpiresAt > Date.now() + 30_000) {
    return secrets.accessToken
  }

  try {
    const tokens = await exchangeToken(
      new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: secrets.refreshToken,
        scope: EBAY_OAUTH_SCOPE
      }),
      secrets.clientId,
      secrets.clientSecret
    )
    const accessToken = typeof tokens.access_token === 'string' ? tokens.access_token : ''
    const expiresIn = typeof tokens.expires_in === 'number' ? tokens.expires_in : 7200
    if (!accessToken) throw new UserFacingError('Sign in to the eBay API again.')
    saveEbayAccessToken(accessToken, expiresIn)
    return accessToken
  } catch (error) {
    if (error instanceof UserFacingError) throw error
    logSafe(error)
    throw new UserFacingError('Sign in to the eBay API again.')
  }
}

export function ebaySignedIn(): boolean {
  return getEbayConnectionState().signedIn
}
