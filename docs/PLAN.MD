# Edit Connections implementation plan

Approved plan for Edit Connections, as specified in `docs/features/EDIT-CONNECTIONS.MD`.

## Behavior

The sidebar shows **Edit Connections** under the tab list, unbolded. It opens a modal on any tab. The modal holds every connection: Cardladder, Fanatics, Alt, PSA Vault, eBay API, Comps API, Gixen, and Google Sheets API. Each connection can be saved or signed in with the same fields and site sign-in used today, and each can be cleared.

Saved logins, API keys, and sessions stay in the existing encrypted files on this Mac, so nothing has to be entered again.

Each tab lists its integrations under the overview. A connected source reads as connected. A missing source is a **Connect** prompt that opens the modal scrolled to that source. Tab login forms and tab sign-out buttons are removed. Tools has no integrations.

## Architecture

Keep the current main-process stores and IPC. Add a renderer modal and a shared integration row. Tabs read connection status and open the modal. No new secret storage.

## Steps

1. Modal, sidebar entry, and existing connection actions — done
2. Replace tab login forms with integration rows — done
3. Update smoke checks and product docs — done
4. Typecheck, test, and verify the modal and rows — done

## Acceptance criteria

- Edit Connections opens a modal from any tab
- Existing saved connections and sessions still work
- Each connection can be saved or signed in, and cleared
- Each tab shows its integration row
- A connect prompt opens the modal scrolled to that source
- Passwords and keys stay encrypted and are not shown back

## Verification

Typecheck and unit tests. Open the app, confirm the modal, the integration rows, a connect prompt scroll, and that an already saved connection still shows as connected.
