/**
 * A fake server for the admin-screen tests (RFC-0016): session endpoints (signed in, no teams),
 * the manifest with screens, the inspector's entries API (cursor paging, filters, detail) and the
 * dashboards layout and widget APIs, the way framework 0.5, inspector and dashboards answer.
 *
 * `respond` runs first and may answer any request itself (failures, hostile data); `calls` records
 * every request as `METHOD path?query` (and `hosts` the host it went to).
 */
import { manifestWithScreens } from './screens.ts'

export interface Entry {
  readonly id: string
  readonly type: string
  readonly requestId: string | null
  readonly status: string | null
  readonly durationMs: number | null
  readonly summary: string
  readonly content: Readonly<Record<string, unknown>>
  readonly createdAt: number
}

export interface WidgetDef {
  readonly name: string
  readonly kind?: 'stat' | 'trend' | 'table'
  readonly display?: string
  readonly label: string
  readonly description?: string | null
  readonly span?: number
  readonly periods?: readonly string[]
  readonly format?: string
  /** The data answered for this widget (any period), or a function of the period. */
  readonly data: unknown | ((period: string | null) => unknown)
}

export interface ScreenServer {
  readonly fetch: typeof globalThis.fetch
  readonly calls: string[]
  readonly hosts: string[]
  entries: Entry[]
  widgets: WidgetDef[]
  manifest: Record<string, unknown>
  /** Answer a request before the defaults (return undefined to fall through). */
  respond?: (url: URL) => Response | Promise<Response> | undefined
  /** Requests to widgets in flight right now, and the most seen at once. */
  inFlight: number
  peakInFlight: number
  /** Delay (ms) of every widget answer. */
  widgetDelay: number
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': status >= 400 ? 'application/problem+json' : 'application/json',
      ...headers,
    },
  })
}

export const problem = (
  status: number,
  code: string,
  extra: Record<string, unknown> = {},
  headers: Record<string, string> = {},
): Response => json({ type: 'about:blank', title: code, status, code, ...extra }, status, headers)

const TYPES = ['request', 'query', 'exception'] as const

/** `count` entries, newest first (`e-0120` … `e-0001`), three per request id. */
export function makeEntries(
  count: number,
  start: number = Date.parse('2026-12-13T10:00:00Z'),
): Entry[] {
  return Array.from({ length: count }, (_, i) => {
    const n = count - i
    const type = TYPES[n % 3] ?? 'request'
    return {
      id: `e-${String(n).padStart(4, '0')}`,
      type,
      requestId: `r-${Math.ceil(n / 3)}`,
      status: type === 'request' ? (n % 5 === 0 ? '500' : '200') : null,
      durationMs: n,
      summary: type === 'query' ? `select ${n}` : `GET /orders/${n}`,
      content:
        type === 'query'
          ? { sql: `select * from orders where id = ${n}`, bindings: [n] }
          : type === 'exception'
            ? { stack: `Error: boom ${n}\n    at handler (app.ts:1:1)` }
            : { method: 'GET', headers: { accept: 'text/html' } },
      createdAt: start - i * 1000,
    }
  })
}

export const ENTRIES_PATH = '/_strutvane/inspector/api/entries'
export const LAYOUT_PATH = '/api/_dashboards/sales'

export const defaultWidgets = (): WidgetDef[] => [
  {
    name: 'revenue',
    kind: 'stat',
    label: 'Revenue',
    description: 'Paid invoices',
    span: 4,
    periods: ['30d', '7d'],
    format: 'currency',
    data: { kind: 'stat', value: 1234.5, previous: 1000, previousWindow: null, change: 0.2345 },
  },
  {
    name: 'signups',
    kind: 'trend',
    label: 'Sign-ups',
    span: 8,
    periods: ['30d', '7d', '1y'],
    data: {
      kind: 'trend',
      interval: 'day',
      points: [
        { start: '2026-12-10T00:00:00.000Z', value: 3 },
        { start: '2026-12-11T00:00:00.000Z', value: null },
        { start: '2026-12-12T00:00:00.000Z', value: 5 },
        { start: '2026-12-13T00:00:00.000Z', value: 4 },
      ],
    },
  },
  {
    name: 'orders',
    kind: 'trend',
    display: 'bar',
    label: 'Orders',
    span: 6,
    periods: ['30d', '7d'],
    data: {
      kind: 'trend',
      interval: 'day',
      points: [
        { start: '2026-12-12T00:00:00.000Z', value: 2 },
        { start: '2026-12-13T00:00:00.000Z', value: -1 },
      ],
    },
  },
  {
    name: 'top',
    kind: 'table',
    label: 'Top customers',
    span: 6,
    periods: [],
    data: {
      kind: 'table',
      groupBy: 'customer',
      rows: [
        { key: 'Acme', value: 10 },
        { key: null, value: 2 },
      ],
      truncated: true,
    },
  },
]

export function screenServer(): ScreenServer {
  const server: ScreenServer = {
    calls: [],
    hosts: [],
    entries: makeEntries(120),
    widgets: defaultWidgets(),
    manifest: manifestWithScreens(),
    inFlight: 0,
    peakInFlight: 0,
    widgetDelay: 0,
    fetch: async (input, init) => {
      const url = new URL(String(input), 'http://app.test')
      const method = init?.method ?? 'GET'
      server.calls.push(`${method} ${url.pathname}${url.search}`)
      server.hosts.push(url.host)
      const own = server.respond?.(url)
      if (own !== undefined) return own
      switch (`${method} ${url.pathname}`) {
        case 'GET /api/auth/me':
          return json({ actor: { id: 'u1', type: 'user', roles: ['admin'] } })
        case 'GET /api/auth/user':
          return problem(404, 'not_found')
        case 'GET /.well-known/strutvane.json':
          return json(server.manifest)
        case `GET ${ENTRIES_PATH}`:
          return entriesPage(server, url)
        case `GET ${LAYOUT_PATH}`:
          return json({
            version: 1,
            dashboard: { name: 'sales', label: 'Sales', description: null, icon: 'x', order: 1 },
            widgets: server.widgets.map((w) => ({
              name: w.name,
              ...(w.kind !== undefined ? { kind: w.kind } : {}),
              ...(w.display !== undefined ? { display: w.display } : {}),
              label: w.label,
              description: w.description ?? null,
              span: w.span ?? 6,
              fn: 'sum',
              periods: w.periods ?? [],
              interval: null,
              format: w.format ?? 'number',
              href: `${LAYOUT_PATH}/widgets/${w.name}`,
            })),
          })
      }
      const detail = new RegExp(`^${ENTRIES_PATH}/([^/]+)$`).exec(url.pathname)
      if (method === 'GET' && detail) {
        const id = decodeURIComponent(detail[1] ?? '')
        const entry = server.entries.find((e) => e.id === id)
        return entry ? json({ data: entry }) : problem(404, 'not_found')
      }
      const widget = new RegExp(`^${LAYOUT_PATH}/widgets/([^/]+)$`).exec(url.pathname)
      if (method === 'GET' && widget) {
        const def = server.widgets.find((w) => w.name === widget[1])
        if (def === undefined) return problem(404, 'not_found')
        server.inFlight += 1
        server.peakInFlight = Math.max(server.peakInFlight, server.inFlight)
        try {
          if (server.widgetDelay > 0) await new Promise((r) => setTimeout(r, server.widgetDelay))
          const period = url.searchParams.get('period')
          const data = typeof def.data === 'function' ? def.data(period) : def.data
          return json({
            version: 1,
            dashboard: 'sales',
            widget: def.name,
            fn: 'sum',
            period,
            window: null,
            computedAt: '2026-12-13T10:00:00.000Z',
            ...(data as Record<string, unknown>),
          })
        } finally {
          server.inFlight -= 1
        }
      }
      return problem(404, 'not_found')
    },
  }
  return server
}

/** The inspector's list: declared filters, newest first, `limit` + opaque cursor. */
function entriesPage(server: ScreenServer, url: URL): Response {
  const q = url.searchParams
  let rows = server.entries
  const type = q.get('type')
  const status = q.get('status')
  const requestId = q.get('request_id')
  if (type !== null) rows = rows.filter((e) => e.type === type)
  if (status !== null) rows = rows.filter((e) => e.status === status)
  if (requestId !== null) rows = rows.filter((e) => e.requestId === requestId)
  const cursor = q.get('cursor')
  if (cursor !== null) {
    const at = rows.findIndex((e) => `c:${e.id}` === cursor)
    rows = at === -1 ? [] : rows.slice(at + 1)
  }
  const limit = Number(q.get('limit') ?? '50')
  const page = rows.slice(0, limit)
  const hasMore = rows.length > limit
  const last = page.at(-1)
  return json({
    data: page,
    meta: {
      page: { size: limit, hasMore, ...(hasMore && last ? { nextCursor: `c:${last.id}` } : {}) },
    },
    next_cursor: hasMore && last ? `c:${last.id}` : null,
  })
}
