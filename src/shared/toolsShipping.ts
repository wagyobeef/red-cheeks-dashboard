export type ToolId = 'alt-shipping'

export type ShippingRow = {
  id: string
  title: string
  costText: string
}

export type ShippingState = {
  totalShippingText: string
  rows: ShippingRow[]
}

export const TOOL_OPTIONS: { id: ToolId; label: string }[] = [
  { id: 'alt-shipping', label: 'Alt Shipping Calculator' }
]

export const SELECTED_TOOL_KEY = 'red-cheeks.tools.selected'
export const ALT_SHIPPING_KEY = 'red-cheeks.tools.alt-shipping'

export function emptyShippingRow(): ShippingRow {
  return { id: crypto.randomUUID(), title: '', costText: '' }
}

export function emptyShippingState(): ShippingState {
  return { totalShippingText: '', rows: [emptyShippingRow()] }
}

export function parseMoney(text: string): number | null {
  const trimmed = text.trim()
  if (!trimmed) return null
  const normalized = trimmed.replace(/\$/g, '').replace(/,/g, '')
  if (!/^-?\d+(\.\d+)?$/.test(normalized)) return null
  const value = Number(normalized)
  return Number.isFinite(value) ? value : null
}

export function allocateShipping(totalShipping: number, costs: number[]): number[] {
  if (costs.length === 0) return []
  if (!(totalShipping > 0)) return costs.map(() => 0)
  const sum = costs.reduce((total, cost) => total + Math.max(0, cost), 0)
  if (!(sum > 0)) return costs.map(() => 0)
  return costs.map((cost) => (totalShipping * Math.max(0, cost)) / sum)
}

export type ComputedShippingRow = {
  id: string
  title: string
  cost: number | null
  shipping: number
  total: number | null
}

export function computeShippingRows(state: ShippingState): ComputedShippingRow[] {
  const totalShipping = parseMoney(state.totalShippingText) ?? 0
  const costs = state.rows.map((row) => parseMoney(row.costText) ?? 0)
  const shares = allocateShipping(totalShipping, costs)
  return state.rows.map((row, index) => {
    const cost = parseMoney(row.costText)
    const shipping = shares[index] ?? 0
    return {
      id: row.id,
      title: row.title,
      cost,
      shipping,
      total: cost === null ? null : cost + shipping
    }
  })
}

export function formatCopyAmount(value: number): string {
  return (Math.round(value * 100) / 100).toFixed(2)
}

export function loadSelectedTool(storage: Storage = localStorage): ToolId {
  const raw = storage.getItem(SELECTED_TOOL_KEY)
  if (raw && TOOL_OPTIONS.some((tool) => tool.id === raw)) return raw as ToolId
  return 'alt-shipping'
}

export function saveSelectedTool(tool: ToolId, storage: Storage = localStorage): void {
  storage.setItem(SELECTED_TOOL_KEY, tool)
}

export function serializeShippingState(state: ShippingState): string {
  return JSON.stringify({
    totalShippingText: state.totalShippingText,
    rows: state.rows.map((row) => ({ id: row.id, title: row.title, costText: row.costText }))
  })
}

export function parseShippingState(raw: string | null): ShippingState {
  if (!raw) return emptyShippingState()
  try {
    const parsed = JSON.parse(raw) as Partial<ShippingState>
    const rows = Array.isArray(parsed.rows)
      ? parsed.rows
          .map((row) => {
            if (!row || typeof row !== 'object') return null
            const item = row as Partial<ShippingRow>
            const id = typeof item.id === 'string' && item.id ? item.id : crypto.randomUUID()
            const title = typeof item.title === 'string' ? item.title : ''
            const costText = typeof item.costText === 'string' ? item.costText : ''
            return { id, title, costText }
          })
          .filter((row): row is ShippingRow => row !== null)
      : []
    return {
      totalShippingText: typeof parsed.totalShippingText === 'string' ? parsed.totalShippingText : '',
      rows: rows.length > 0 ? rows : [emptyShippingRow()]
    }
  } catch {
    return emptyShippingState()
  }
}

export function loadShippingState(storage: Storage = localStorage): ShippingState {
  return parseShippingState(storage.getItem(ALT_SHIPPING_KEY))
}

export function saveShippingState(state: ShippingState, storage: Storage = localStorage): void {
  storage.setItem(ALT_SHIPPING_KEY, serializeShippingState(state))
}
