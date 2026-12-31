# Fanatics Selling

## Purpose

Fanatics Collect is an online marketplace for graded cards. We will add a tab to the app to keep track of the cards the user has in the Fanatics vault and their selling status.

## Integrations

- Fanatics
- Cardladder
- Alt

## Sections

Data that will be displayed in this tab can primarily be found in the Collection tab of the Fanatics site. The Collection tab has the following information:

- Item: name of the graded card
- Certification ID: ID that identifies the graded card, found under the item name
- Vault Status: whether the card is in the owner's possession, is in the process of being bought by another user, or is in the process of being shipped elsewhere
- Marketplace Status: whether the card is listed on the Fanatics marketplace, including listing date and price
- Origin: where and when the card was acquired into the Fanatics vault

### Overall Data

In this section, we display important summary data, including:

- FanCash: available in Wallet tab
- Number of Cards: number of cards in the Fanatics vault
- Value in Vault: sum of purchase price of all cards in the user's Fanatics vault
- Value Pending Shipment: sum of purchase price of all cards pending shipment
- Total Pending Sales: sum of the value of cards that are pending payment. This data can be found in the "Sold" tab of the "Selling" tab in Fanatics. Pending cards will either have a "Waiting for buyer's payment" or "Payout in progress" status
- Total Value: total value of FanCash, value in vault, value pending shipment, and value pending sale.

### Listed Cards

Cards that are currently listed on the Fanatics Marketplace. For each card, we want to display the following information:

- Item name
- Certification ID
- Guide Price
- Purchase price
- Listing price
- Margin: difference between listing price and purchase price
- Favorites: number of favorites the listing has
- Days since listing
- Days since acquisition

At the top of the section, we display the number of cards listed.

At the top right of the card, we will have a selector for choosing how the listed cards will be sorted. Options for sorting include:

- Listing price (from highest to lowest)
- Time listed (from most recent to oldest)

The sorting option selected should be persisted.

### Pending sales

Cards that are pending payment in the Fanatics Selling tab. For each card, we want to display the following information:

- Item name
- Certification ID (needs to cross-reference Collection data)
- Purchase price (needs to cross-reference Collection Data)
- Sale price
- Profit
- Sale date
- Days from acquisition to sale (needs to cross-reference Collection data)
- Payment status: "In progress" or "Waiting for buyer"
  At the top of the section, we display the number of cards pending sale, total value of cards pending sale and the total profit.

### Pending shipment

Cards that are pending shipment and have the status "Retrieval in progress". For each card, we want to display the following information:

- Item name
  At the top of the section, we display the number of cards being shipped.

### Unlisted Cards

Cards that are in the Fanatics vault but don't fit into any of the above categories. For each card, we want to display the following information:

- Item name
- Purchase price of card
- Days since acquisition
  At the top of the section, we display the number of unlisted cards.

For each of the rows in the above sections, the items should be clickable and take the user to the card's Fanatics page. Clicking a listed or unlisted item name opens the Card Ladder and Alt pages for that card's cert plus that Fanatics page as tabs in the same Chrome window, in this order: Card Ladder, Alt, then Fanatics. Card Ladder is shown first, so the data can be checked before looking at the Fanatics page. The Alt tab uses the saved Alt session and opens the cert's grading company and grade.
