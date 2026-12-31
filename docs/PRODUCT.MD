# Product

## Overview

Red Cheeks Dashboard is an internal business dashboard for managing the day-to-day operations of Red Cheeks TCG, which is a business centered around the reselling of cards and graded slabs of the Pokemon TCG.

The dashboard consolidates tools and business information that would otherwise be spread across seperate applications, spreadsheets, and marketplaces.

---

## Goals

- Display relevant business data from personal spreadsheets and consolidate market data from different platforms and marketplaces
- Assist with the automation of purchasing through tools that help schedule auction bids on sites like eBay
- By consolidating market data, it will assist with overall day-to-day buying and selling decisions, while also helping during time-sensitive auction environments
- Automated tools will narrow down opportunities that require human judgement and allow for the scheduling of business actions, which will allow for work to be done during concentrated sessions instead of constant monitoring of platforms

---

## Users

### Primary User

The application is currently designed for a single business owner

Multi-user functionality is not currently required

---

## Platform

- Desktop Electron application, as the dashboard will be used solely from personal devices but may be downloaded on multiple devices

---

## Core Product Structure

The application consists of a persistent dashboard with separate tools accessible through the main navigation

Edit Connections sits under the tab list and opens a modal for Cardladder, Fanatics, Alt, PSA Vault, eBay API, Comps API, Gixen, and Google Sheets API. Saved logins, keys, and sessions stay on this Mac. Each tab shows its integrations under the overview, and a connect prompt opens the modal at that connection

### Home

- The Home tab serves as an overview of personal business data that is kept up to date on Google Sheets

### Fanatics Auctions

- The Fanatics Auctions tab shows the current Fanatics Collect weekly auction: winning, outbid, and watched counts, bid totals with the buyer's premium, and each active bid
- Watched lots that have no bid appear in a Watching section of up to 20 lots. A heart on each row watches or unwatches that lot on Fanatics
- The Fanatics Selling tab shows the cards in the Fanatics vault: FanCash, card count, value in vault, value pending shipment, pending sales, and a total value that includes all of those, plus listed cards, sales waiting on payment, cards being shipped back, and unlisted cards
- The Fanatics session stays on this Mac and is shared by Auctions and Selling. It is used to read the account, watch or unwatch a lot, and to open a card in Chrome already signed in
- Clicking a Fanatics auction item name opens the Card Ladder and Alt pages for the lot's cert and that listing as tabs in the same Chrome window, ordered Card Ladder, Alt, then Fanatics, with Card Ladder shown first. The Alt tab uses the same Alt session as Alt Auctions and Alt Selling, and opens the cert's grading company and grade. Card Ladder and Alt are connected from Edit Connections
- Clicking a listed or unlisted Fanatics Selling item name opens the Card Ladder and Alt pages for that card's cert and that Fanatics page as tabs in the same Chrome window, ordered Card Ladder, Alt, then Fanatics, with Card Ladder shown first. The Alt tab uses the saved Alt session and opens the cert's grading company and grade

### Alt Auctions

- The Alt Auctions tab shows the current Alt weekly auction: winning, outbid, and watched counts, bid totals with the buyer's premium, and each active bid
- Watched lots that have no bid appear in a Watching section of up to 30 lots. A heart on each row watches or unwatches that lot on Alt
- The Alt Selling tab shows the cards in the Alt vault: purchase-price total, pending-sales total, listed cards, sales waiting on payment, and unlisted cards
- The Alt session stays on this Mac and is shared by Auctions and Selling. It is used to read the account, watch or unwatch a lot, and to open a card in Chrome already signed in
- Clicking an Alt auction item name opens the Card Ladder cert page, the Alt cert sales page, and that Alt auction listing as tabs in the same Chrome window, ordered Card Ladder, Alt sales data, then the Alt auction listing, with Card Ladder shown first. The Alt cert tab uses the saved Alt session and opens the cert's grading company and grade. Card Ladder is connected from Edit Connections

### PSA Selling

- The PSA Selling tab shows PSA Vault cards: reported cost from self-entered purchase prices, card count, pending sales from Processing Payout items, and a vaulted-cards list with listing price, projected payout, margin, likes, and days vaulted
- The PSA Vault session stays on this Mac and is used to read the vault and open a card in Chrome already signed in
- Clicking a PSA Selling item name opens the PSA Vault page, the Card Ladder cert page, and the Alt cert page as tabs in the same Chrome window, ordered PSA Vault, Card Ladder, then Alt, with PSA Vault shown first. The Alt tab uses the saved Alt session and opens the cert's grading company and grade. Card Ladder and Alt are connected from Edit Connections

### Tools

- Miscellaneous tools that will not have their own main tab
- Includes an Alt Shipping Calculator that splits a vault shipment fee across cards by purchase cost, with local persistence for the current shipment
