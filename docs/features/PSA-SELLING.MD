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

### Vaulted cards

Cards that are stored in the PSA vault. For each card, we want to display the following information:

- Item name (link to eBay listing next to it)
- Cert (certification ID of the slab)
- Purchase price (as input so it can be self-reported)
- Listing price (if listed in selling tab)
- Projected payout (payout formula can be found on PSA Vault site)
- Margin: difference between listing price and projected payout (if purchase price inputted)
- Likes: Number of likes on the eBay listing
- Days vaulted
- Last Updated: the time at which the number of likes was last updated

Listed cards should be at the top of the Vaulted cards section. The section should first be sorted by listed/non-listed and then by purchase price.

Clicking on a title in the Vaulted cards section should bring the user to the card's page on the PSA Vault site.
