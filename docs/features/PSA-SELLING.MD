# PSA Selling

## Purpose

PSA Vault is a service that allows you to vault cards with the PSA company and sell through their storefront on eBay. We will add a tab to the app to keep track of the cards the user has in the PSA vault and their selling status.

## Login

If there is no existing PSA Vault session, the tab should prompt the user to sign in. The app will save the session token, so it can continue observing the user's PSA Vault account. The session token is only retrieved once two-factor authentication on the PSA site is completed.

## Sections

Data that will displayed in this tab can be found in the collectors.com collection page:

- Vaulted items: app.collectors.com/collection/vaulted
- Listed items: app.collectors.com/collection/selling
- Sold items: app.collectors.com/collection/sold

### Overall data

In this section, we display important summary data:

- Reported Cost: sum of purchase price of all cards in user's PSA vault (will be self-reported)
- Number of Cards: number of cards in PSA vault
- Total Pending Sales: sum of the proceeds of cards "Processing Payout" in the sold tab

We have a place to save our API key for Comps API. The key should be stored **privately** and **securely**.

### Vaulted cards

Cards that are stored in the PSA vault. For each card, we want to display the following information:

- Item name (prefixed by grading co. (e.g. PSA, CGC, or BGS) and grade, link to eBay listing next to it)
- Cert (certification ID of the slab)
- Purchase price (as input so it can be self-reported)
- Green value (Cardladder price)
- Listing price (if listed in selling tab)
- Projected payout (payout formula can be found on PSA Vault site)
- Margin: difference between listing price and projected payout (if purchase price inputted)
- Views (24h) (views in the last 24 hours, from Comps API)
- Total Watchers (from Comps API)
- Watchers (1d) (watchers from last 24 hours, from Comps API)
- Watchers (7d) (watchers from last 7 days, from Comps API)
- PSA Partner Offer
- Days listed
- Days vaulted

Listed cards should be at the top of the Vaulted cards section.

Clicking on a title in the Vaulted cards section should bring the user to the card's page on the PSA Vault site.

The subtitle of the card should show the number of vaulted cards, the number of Comps API requests we have made this monthly billing cycle, and the last time we have refreshed the card with Comps API data. We should only refresh the Comps API data if we have not updated it in the past six hours. We should also batch the Comps API requests as efficiently as possible to reduce the number of requests.

At the top right of the card, we will have a selector for choosing how the vaulted cards will be sorted. Options for sorting include:

- Listing price (from highest to lowest)
- Time listed (from most recent to oldest)
- Number of watchers (from highest to lowest)
- Number of views (24h) (from highest to lowest)

### Inbound cards

Cards that are inbound to the PSA vault but not ready for listing. These items can be found in the All Items tab of the PSA vault and have a "Vault Bound" status. For each card, we want to display the following information:

- Item name
- Cert
- Purchase price (self-reported)

Purchase prices for these inbound items should also factor into the Reported Cost in Overview. These purchase prices should also persist when the status of an item changes to Vaulted.

### Pending sales

Cards that are "Processing Payout" in the sold tab. For each card, we want to display the following information:

- Item name
- Cert
- Purchase price (self-reported)
- Listing price (price at which the card was sold)
- Payout
- Margin
