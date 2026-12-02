# PSA Selling implementation plan

Approved plan for the PSA Selling tab, as specified in `docs/features/PSA-SELLING.MD`.

## Behavior

The sidebar lists PSA Selling under Alt Selling. With no PSA session, the tab asks the user to sign in on Collectors.com / PSA Vault. The session is saved only after two-factor authentication completes.

Overview metrics:

- Reported Cost: sum of self-reported purchase prices for vaulted cards
- Cards: count of vaulted cards
- Pending sales: sum of proceeds for sold items in “Processing Payout”

One section: **Vaulted cards**. Listed cards sort above unlisted, then by purchase price. Columns: item, purchase price (editable, persisted locally), listing price, projected payout (PSA eBay consignment rate card), margin (projected payout − purchase), likes, days vaulted. A row opens that card on the PSA Vault site.

No separate Pending sales table in v1.

## Architecture

Mirror Alt Selling: encrypted session store, BrowserWindow sign-in, main-process fetch of vaulted / selling / sold collection pages, shared board builder, renderer panel. Purchase prices use a local note store (like auction market notes). Projected payout uses the published PSA eBay fee tiers.

## Steps

1. Shared payout math, parsers, board builder, and unit tests
2. PSA session store + BrowserWindow sign-in after 2FA
3. Fetch vaulted, selling, and sold data; open card URLs in Chrome
4. Renderer tab, editable purchase prices, overview + vaulted table
5. Wire nav (under Alt Selling), preload IPC, PRODUCT, smoke check

## Acceptance criteria

- Sidebar opens PSA Selling under Alt Selling
- Signed-out state prompts PSA Vault sign-in
- Overview shows reported cost, card count, and pending sales total
- Vaulted table sorts listed first, then by purchase price
- Purchase prices persist locally and feed reported cost and margin
- Projected payout matches the PSA consignment rate card
- Row opens the card on the PSA Vault site

## Verification

Unit tests for payout tiers and board sorting. Typecheck. Electron smoke opens the tab and expects the sign-in prompt. Live vault data needs the user’s PSA account.

## Status

- [x] Shared board + payout tests
- [x] Session + fetch
- [x] Renderer tab
- [x] Nav, PRODUCT, smoke
- [x] Verify
