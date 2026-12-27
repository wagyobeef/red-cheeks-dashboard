# Ebay Auctions

## Purpose

When bidding on eBay auctions, sniping often leads to better prices for the buyer than if they leave a max bid. However, it is unfeasible for an eBay sniper to time every auction manually. As a result, we will create a wrapper around Gixen.com, a tool that allows for the scheduling of eBay bids.

## Core Requirements

### Login

Since it seems like Gixen.com doesn't persist sessions well, the user will input the username and password that can be used to log in to their Gixen account. The password should be stored **securely** and **privately**.

### Data Overview

The user should be able to view overall data for their currently scheduled bids. Important stats are:

1. Value of bids that are currently winning
2. Number of currently winning bids

## Bidding List

We want to show a view of the scheduled bids on Gixen.com. This can be found in its My Snipes tab. For each bid, we want the following information:

1. Item name (clicking it should bring the user to the eBay listing)
2. Seller
3. Remaining Time (time until auction closes)
4. Current bid (current price of the auction)
5. Scheduled bid (bid price set on Gixen)

Scheduled bids should be sorted, from ending soonest to latest.

At the end of each row, there should be an input, where a user can input a new scheduled bid and an update button. There should also be a delete button to cancel the scheduled bid. Both of these actions should reflect on the user's bids on Gixen.com.

At the top right of the section, add a "Clean" button that cleans up auctions that have already ended. On Gixen.com, this is done using the "Purge Old" button.

## Watchlist

Using the eBay API, we will display the items currently active on the user's eBay auction watchlist. For each item, we want the following information:

1. Item name (clicking it should bring the user to the eBay listing)
2. Seller
3. Cert (cached after first lookup)
4. Remaining Time (time until auction closes)
5. Current bid (current price of the auction)

Look up each cert the first time an item appears and reuse the cached cert on later refreshes. Fetch uncached certs in batches.

Items should be sorted, from ending soonest to latest.

At the end of each row, there should be an input, where a user can input a new scheduled bid and an update button. This action will use the item's id to schedule a bid on Gixen.com.

An item should only appear on one of the two lists. If a bid is already scheduled for the item, it should appear in the Bidding List. Otherwise, it will show up in the Watchlist.
