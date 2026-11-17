# Tools

## Purpose

The Tools tab will be for tools that are not substantial enough to have their own tab on the dashboard.

## Layout

There will be a tab selector at the top of the tab with the different tool options. The default tool when opening the tab is the last selected tool.

## Tools

### Alt Shipping Calculator

Alt is a marketplace with a vault that allows users to store the cards they buy on the site. However, when I want to sell the cards on a different platform or in person, I have to ship them out for a fee. The Alt shipping calculator will help calculate the shipping fee per card for accounting purposes.

User will input the total shipping cost for a shipment.

Below it, the user can input the list of cards in the shipment. Each row will have a title input for the card and the cost of the card. The next column of the row will be the shipping cost of the card, which is calculated as the proportion of the shipping cost as a proportion of the total cost of all the cards in the shipment. The shipping cost should have an icon next to it with an easy copy to clipboard icon. The last row is the total cost of the card and shipping.

To make navigating the card list easy, tabbing in a row should move the user to the next input in the row or to the first input in the next row. If there is no next row, tabbing should create a new card list row. A row can also be added by an add button underneath the list. Rows should also be able to be deleted.

We want to store the information for the alt shipment in local storage, so it can be returned to even if the app restarts. We should also have a reset button at the bottom for resetting the tool in case we want to do a new alt shipment.
