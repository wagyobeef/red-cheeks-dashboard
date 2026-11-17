# Tools tab implementation plan

Approved plan for the Tools sidebar tab and Alt Shipping Calculator, as specified in `docs/features/TOOLS.MD`.

## Behavior

The sidebar lists Tools after Alt Selling. The Tools panel has a top tool selector (segmented control). The default tool is the last selected tool, restored from local storage. The only tool for now is Alt Shipping Calculator.

Alt Shipping Calculator:

- Total shipping cost input at the top
- Card rows: title, card cost, calculated shipping share, total (card + shipping)
- Shipping share = total shipping × (card cost ÷ sum of card costs); when the cost sum is 0, shares are 0
- Copy icon next to each shipping share copies the amount to the clipboard
- Tab moves through title → cost → next row title; Tab from the last row’s cost creates a new row and focuses its title
- Add button under the list; delete control on each row (always keep at least one row)
- State persists in renderer `localStorage` across app restarts
- Reset clears to one empty row and an empty total shipping field

## Architecture

Pure allocation and persistence helpers live in `src/shared`. The renderer owns the Tools panel and localStorage. No main-process or preload changes.

## Steps

1. Shared shipping math, row totals, and localStorage serialize/parse helpers with unit tests
2. Tools panel: tool selector + Alt Shipping Calculator UI
3. Wire sidebar nav, styles, PRODUCT, and smoke check
4. Run unit tests and typecheck

## Acceptance criteria

- Sidebar opens Tools
- Tool selector restores the last selected tool
- Shipping shares are proportional to card costs
- Tab on the last cost field creates a row
- Add, delete, copy, and reset work
- Calculator state survives a restart via localStorage

## Verification

Unit tests for allocation and persistence helpers. Typecheck. Electron smoke opens the Tools tab.

## Status

- [x] Shared shipping helpers + tests
- [x] Tools panel UI
- [x] Sidebar, styles, PRODUCT, smoke
- [x] Verify
