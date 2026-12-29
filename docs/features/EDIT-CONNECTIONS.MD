# Edit Connections

## Purpose

Because data from different sites and sources can be used across different tools in the dashboard, we want a centralized place to store login and key information for these sources, so we don't have to input it in every tool.

For login information, passwords must be stored **securely** and **privately**. For APIs, keys must be stored **securely** and **privately**.

## Layout

Edit Connections will be found directly under the list of tabs, unbolded to differentiate it. Instead of opening to a different page, it will open as a modal, so it can be accessed on any tab.

## Connections

Connections should maintain sessions unless stated otherwise.

- Cardladder
  - Req: email, password
- Fanatics
  - User signs in manually on the site
- Alt
  - User signs in manually on the site
- PSA Vault
  - User signs in manually on the site
- eBay API
  - Req: App ID, Cert ID, RuName
- Comps API
  - Req: API key
- Gixen
  - Req: username, password
- Google Sheets API
  - Req: Google OAuth client ID, Google OAuth client secret, Spreadsheet URL or ID

Each connection can be cleared, which clears the stored login information or drops the existing session.

## Tab Integration

At the bottom of the overview of each tab, it should show a row of integrated sources. Each one either reports connectedness or is a prompt for the user to connect (e.g. eBay API connected, **Connect Comps API**, Gixen connected). If the user clicks on a connect prompt, it opens the Edit Connections modal, scrolled to the source they want to connect to.
