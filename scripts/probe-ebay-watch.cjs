/**
 * Probe whether this eBay keyset returns Browse API watchCount.
 *
 * Usage:
 *   EBAY_CLIENT_ID='…' EBAY_CLIENT_SECRET='…' ./node_modules/.bin/electron scripts/probe-ebay-watch.cjs
 *   # optional item ids:
 *   … electron scripts/probe-ebay-watch.cjs 117561041794 307327115926
 *
 * Client ID defaults to the App ID saved in ebay.json (plaintext).
 * Client Secret must come from EBAY_CLIENT_SECRET (safeStorage won't decrypt outside the app).
 */
const { app } = require('electron')
const fs = require('fs')
const path = require('path')

const DEFAULT_IDS = ['117561041794', '307327115926', '117554459778']
const ITEM_IDS = process.argv.slice(2)

async function token(clientId, clientSecret, body) {
  const response = await fetch('https://api.ebay.com/identity/v1/oauth2/token', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body,
    signal: AbortSignal.timeout(20_000)
  })
  const json = await response.json()
  return { status: response.status, json }
}

async function browse(accessToken, legacyItemId) {
  const url = new URL('https://api.ebay.com/buy/browse/v1/item/get_item_by_legacy_id')
  url.searchParams.set('legacy_item_id', legacyItemId)
  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'X-EBAY-C-MARKETPLACE-ID': 'EBAY_US',
      Accept: 'application/json'
    },
    signal: AbortSignal.timeout(20_000)
  })
  const text = await response.text()
  let json
  try {
    json = JSON.parse(text)
  } catch {
    return { status: response.status, raw: text.slice(0, 300) }
  }
  return {
    status: response.status,
    itemId: json.itemId,
    title: typeof json.title === 'string' ? json.title.slice(0, 80) : undefined,
    hasWatchCountKey: Object.prototype.hasOwnProperty.call(json, 'watchCount'),
    watchCount: json.watchCount,
    error: json.errors?.[0]?.message,
    interestingKeys: Object.keys(json).filter((key) => /watch|view|count|legacy/i.test(key))
  }
}

app.whenReady().then(async () => {
  try {
    const ebayPath = path.join(
      process.env.HOME,
      'Library/Application Support/red-cheeks-dashboard/ebay.json'
    )
    let savedClientId = ''
    try {
      const data = JSON.parse(fs.readFileSync(ebayPath, 'utf8'))
      savedClientId = typeof data.clientId === 'string' ? data.clientId : ''
    } catch {
      // optional
    }

    const clientId = (process.env.EBAY_CLIENT_ID || savedClientId || '').trim()
    const clientSecret = (process.env.EBAY_CLIENT_SECRET || '').trim()
    if (!clientId || !clientSecret) {
      console.error(
        'Set EBAY_CLIENT_SECRET (and EBAY_CLIENT_ID if needed). Example:\n' +
          `  EBAY_CLIENT_ID='${clientId || 'YourAppId'}' EBAY_CLIENT_SECRET='your-cert-id' ./node_modules/.bin/electron scripts/probe-ebay-watch.cjs`
      )
      app.exit(1)
      return
    }

    console.log('clientId', clientId)
    console.log('--- client_credentials ---')
    const appTok = await token(
      clientId,
      clientSecret,
      new URLSearchParams({
        grant_type: 'client_credentials',
        scope: 'https://api.ebay.com/oauth/api_scope'
      })
    )
    console.log(
      JSON.stringify({
        status: appTok.status,
        error: appTok.json.error,
        error_description: appTok.json.error_description,
        expires_in: appTok.json.expires_in
      })
    )
    if (!appTok.json.access_token) {
      app.exit(1)
      return
    }

    const ids = ITEM_IDS.length > 0 ? ITEM_IDS : DEFAULT_IDS
    console.log('--- Browse get_item_by_legacy_id (application token) ---')
    for (const id of ids) {
      const result = await browse(appTok.json.access_token, id)
      console.log(id, JSON.stringify(result))
    }
  } catch (error) {
    console.error(error)
    app.exit(1)
    return
  }
  app.quit()
})
