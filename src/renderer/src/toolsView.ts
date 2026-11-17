import { formatUsd } from '../../shared/present'
import {
  computeShippingRows,
  emptyShippingRow,
  emptyShippingState,
  formatCopyAmount,
  loadSelectedTool,
  loadShippingState,
  saveSelectedTool,
  saveShippingState,
  TOOL_OPTIONS,
  type ShippingRow,
  type ShippingState,
  type ToolId
} from '../../shared/toolsShipping'

let requestRender = (): void => {}
let selectedTool: ToolId = 'alt-shipping'
let shipping: ShippingState = emptyShippingState()
let focusRowId: string | null = null
let loaded = false

export function bindTools(render: () => void): void {
  requestRender = render
}

function ensureLoaded(): void {
  if (loaded) return
  loaded = true
  selectedTool = loadSelectedTool()
  shipping = loadShippingState()
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function persist(): void {
  saveShippingState(shipping)
}

function moneyCell(value: number | null): string {
  return value === null ? '—' : formatUsd(value)
}

function copyIcon(): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  for (const path of [
    'M8 8h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2z',
    'M6 16H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1'
  ]) {
    const shape = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    shape.setAttribute('d', path)
    svg.append(shape)
  }
  return svg
}

function trashIcon(): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  for (const path of ['M3 6h18', 'M8 6V4h8v2', 'M6 6l1 14h10l1-14', 'M10 10v6', 'M14 10v6']) {
    const shape = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    shape.setAttribute('d', path)
    svg.append(shape)
  }
  return svg
}

function toolSelector(): HTMLElement {
  const group = el('div', 'segmented tool-selector')
  group.setAttribute('role', 'group')
  group.setAttribute('aria-label', 'Tool')
  for (const tool of TOOL_OPTIONS) {
    const selected = tool.id === selectedTool
    const node = el('button', selected ? 'segment is-selected' : 'segment', tool.label)
    node.type = 'button'
    node.setAttribute('aria-pressed', selected ? 'true' : 'false')
    node.addEventListener('click', () => {
      if (tool.id === selectedTool) return
      selectedTool = tool.id
      saveSelectedTool(selectedTool)
      requestRender()
    })
    group.append(node)
  }
  return group
}

function refreshComputed(root: HTMLElement): void {
  const computed = computeShippingRows(shipping)
  for (const row of computed) {
    const shippingNode = root.querySelector<HTMLElement>(`[data-shipping-id="${row.id}"]`)
    const totalNode = root.querySelector<HTMLElement>(`[data-total-id="${row.id}"]`)
    if (shippingNode) shippingNode.textContent = formatUsd(row.shipping)
    if (totalNode) totalNode.textContent = moneyCell(row.total)
  }
}

function addRow(afterId?: string): void {
  const row = emptyShippingRow()
  if (afterId) {
    const index = shipping.rows.findIndex((item) => item.id === afterId)
    if (index >= 0) shipping.rows.splice(index + 1, 0, row)
    else shipping.rows.push(row)
  } else {
    shipping.rows.push(row)
  }
  focusRowId = row.id
  persist()
  requestRender()
}

function deleteRow(id: string): void {
  if (shipping.rows.length <= 1) {
    shipping.rows = [emptyShippingRow()]
  } else {
    shipping.rows = shipping.rows.filter((row) => row.id !== id)
  }
  persist()
  requestRender()
}

function resetShipping(): void {
  shipping = emptyShippingState()
  persist()
  requestRender()
}

async function copyShipping(amount: number, button: HTMLButtonElement): Promise<void> {
  const text = formatCopyAmount(amount)
  try {
    await navigator.clipboard.writeText(text)
    button.classList.add('is-copied')
    window.setTimeout(() => button.classList.remove('is-copied'), 900)
  } catch {
    button.classList.add('is-copy-failed')
    window.setTimeout(() => button.classList.remove('is-copy-failed'), 900)
  }
}

function shippingCalculator(): HTMLElement {
  const card = el('section', 'card wide')
  card.append(el('h2', undefined, 'Alt Shipping Calculator'))
  card.append(
    el(
      'p',
      'lede',
      'Split a vault shipment fee across cards by purchase cost for accounting.'
    )
  )

  const totalField = el('label', 'shipping-total-field')
  totalField.htmlFor = 'alt-shipping-total'
  totalField.append('Total shipping cost')
  const totalInput = el('input')
  totalInput.id = 'alt-shipping-total'
  totalInput.type = 'text'
  totalInput.inputMode = 'decimal'
  totalInput.placeholder = '0.00'
  totalInput.value = shipping.totalShippingText
  totalInput.autocomplete = 'off'
  totalInput.addEventListener('input', () => {
    shipping.totalShippingText = totalInput.value
    persist()
    refreshComputed(card)
  })
  totalField.append(totalInput)
  card.append(totalField)

  const table = el('div', 'shipping-table')
  table.setAttribute('role', 'table')
  table.setAttribute('aria-label', 'Shipment cards')

  const head = el('div', 'shipping-row shipping-head')
  head.setAttribute('role', 'row')
  for (const label of ['Card', 'Cost', 'Shipping', 'Total', '']) {
    const cell = el('div', undefined, label)
    cell.setAttribute('role', 'columnheader')
    head.append(cell)
  }
  table.append(head)

  const computed = computeShippingRows(shipping)
  shipping.rows.forEach((row, index) => {
    table.append(shippingRow(row, computed[index]?.shipping ?? 0, computed[index]?.total ?? null, card))
  })
  card.append(table)

  const actions = el('div', 'actions shipping-actions')
  const add = el('button', undefined, 'Add card')
  add.type = 'button'
  add.addEventListener('click', () => addRow())
  const reset = el('button', undefined, 'Reset')
  reset.type = 'button'
  reset.addEventListener('click', () => resetShipping())
  actions.append(add, reset)
  card.append(actions)

  queueMicrotask(() => {
    if (!focusRowId) return
    const input = card.querySelector<HTMLInputElement>(`input[data-title-id="${focusRowId}"]`)
    focusRowId = null
    input?.focus()
  })

  return card
}

function shippingRow(
  row: ShippingRow,
  shippingAmount: number,
  totalAmount: number | null,
  root: HTMLElement
): HTMLElement {
  const node = el('div', 'shipping-row')
  node.setAttribute('role', 'row')
  node.dataset.rowId = row.id

  const titleCell = el('div', 'shipping-title')
  titleCell.setAttribute('role', 'cell')
  const titleInput = el('input')
  titleInput.type = 'text'
  titleInput.placeholder = 'Card title'
  titleInput.value = row.title
  titleInput.autocomplete = 'off'
  titleInput.dataset.titleId = row.id
  titleInput.addEventListener('input', () => {
    row.title = titleInput.value
    persist()
  })
  titleCell.append(titleInput)

  const costCell = el('div', 'shipping-cost')
  costCell.setAttribute('role', 'cell')
  const costInput = el('input')
  costInput.type = 'text'
  costInput.inputMode = 'decimal'
  costInput.placeholder = '0.00'
  costInput.value = row.costText
  costInput.autocomplete = 'off'
  costInput.dataset.costId = row.id
  costInput.addEventListener('input', () => {
    row.costText = costInput.value
    persist()
    refreshComputed(root)
  })
  costInput.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab' || event.shiftKey) return
    const isLast = shipping.rows[shipping.rows.length - 1]?.id === row.id
    if (!isLast) return
    event.preventDefault()
    addRow(row.id)
  })
  costCell.append(costInput)

  const shippingCell = el('div', 'shipping-share')
  shippingCell.setAttribute('role', 'cell')
  const shippingValue = el('span', 'shipping-amount')
  shippingValue.dataset.shippingId = row.id
  shippingValue.textContent = formatUsd(shippingAmount)
  const copy = el('button', 'icon-button shipping-copy')
  copy.type = 'button'
  copy.tabIndex = -1
  copy.setAttribute('aria-label', 'Copy shipping cost')
  copy.title = 'Copy shipping cost'
  copy.append(copyIcon())
  copy.addEventListener('click', () => {
    const amount = computeShippingRows(shipping).find((item) => item.id === row.id)?.shipping ?? 0
    void copyShipping(amount, copy)
  })
  shippingCell.append(shippingValue, copy)

  const totalCell = el('div', 'shipping-total')
  totalCell.setAttribute('role', 'cell')
  totalCell.dataset.totalId = row.id
  totalCell.textContent = moneyCell(totalAmount)

  const deleteCell = el('div', 'shipping-delete')
  deleteCell.setAttribute('role', 'cell')
  const remove = el('button', 'icon-button')
  remove.type = 'button'
  remove.tabIndex = -1
  remove.setAttribute('aria-label', 'Delete row')
  remove.title = 'Delete row'
  remove.append(trashIcon())
  remove.addEventListener('click', () => deleteRow(row.id))
  deleteCell.append(remove)

  node.append(titleCell, costCell, shippingCell, totalCell, deleteCell)
  return node
}

export function toolsPanel(): HTMLElement {
  ensureLoaded()
  const stack = el('div', 'stack')
  stack.append(toolSelector())
  if (selectedTool === 'alt-shipping') stack.append(shippingCalculator())
  return stack
}
