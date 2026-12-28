/**
 * A fake API for the board and calendar screen tests (hub RFC-0037): session endpoints (signed in,
 * no teams), a manifest with a `Deal` resource (an enum `stage`, an integer `position`) and a
 * `Visit` resource (timestamps), the `resource-board` / `resource-calendar` entries
 * `@strutvane/resource-views` serves, and the framework's list and update routes for both.
 *
 * The list route reads `filter[stage][eq]`, `sort`, `page[number]` and `page[size]` the way the
 * framework does; the calendar's range filters are recorded, not applied (the tests choose rows
 * inside the grid). `respond` answers first (failures, delays); `writes` records every PATCH with
 * its headers and body; `calls` every request as `METHOD path?query`.
 */
import type { ResourceDescriptor } from '@strutvane/framework/contracts'
import { field, manifest, resource } from './manifest.ts'
import { json, problem } from './screen-server.ts'

export { json, problem }

export interface DealRow {
  id: string
  name: string
  amount: number
  stage: string
  position: number | null
}

export interface VisitRow {
  id: string
  title: string
  starts_at: string
  ends_at: string | null
}

export interface Write {
  readonly path: string
  readonly headers: Readonly<Record<string, string>>
  readonly body: Record<string, unknown>
}

export interface ViewServer {
  readonly fetch: typeof globalThis.fetch
  readonly calls: string[]
  readonly writes: Write[]
  deals: DealRow[]
  visits: VisitRow[]
  manifest: Record<string, unknown>
  respond?: (
    url: URL,
    method: string,
    body: unknown,
    headers: Readonly<Record<string, string>>,
  ) => Response | Promise<Response> | undefined
  /** Lists in flight right now, and the most seen at once. */
  inFlight: number
  peakInFlight: number
  /** Delay (ms) of every list answer. */
  listDelay: number
}

export const dealResource: ResourceDescriptor = resource({
  name: 'Deal',
  path: 'deals',
  label: 'Deal',
  pluralLabel: 'Deals',
  titleField: 'name',
  fields: [
    field({ name: 'name', type: 'string', label: 'Name', sortable: true }),
    field({ name: 'amount', type: 'decimal', label: 'Amount', sortable: true }),
    field({
      name: 'stage',
      type: 'enum',
      label: 'Stage',
      enumValues: ['lead', 'qualified', 'won', 'lost'],
      filterOperators: ['eq'],
      sortable: true,
    }),
    field({ name: 'position', type: 'integer', label: 'Position', sortable: true }),
  ],
})

export const visitResource: ResourceDescriptor = resource({
  name: 'Visit',
  path: 'visits',
  label: 'Visit',
  pluralLabel: 'Visits',
  titleField: 'title',
  fields: [
    field({ name: 'title', type: 'string', label: 'Title', sortable: true }),
    field({ name: 'starts_at', type: 'datetime', label: 'Starts', sortable: true }),
    field({ name: 'ends_at', type: 'datetime', label: 'Ends', sortable: true }),
  ],
})

/** The board entry `@strutvane/resource-views` serves for `Deal` (labels resolved). */
export const boardEntry = {
  id: 'resource-views.pipeline',
  type: 'resource-board',
  typeVersion: 1,
  path: '/views/pipeline',
  title: 'Pipeline',
  nav: { group: 'Sales', icon: 'columns', order: 1 },
  resource: 'Deal',
  primaryKey: 'id',
  groupBy: 'stage',
  lanes: [
    { value: 'lead', label: 'Lead' },
    {
      value: 'qualified',
      label: { key: 'resource-views.view.pipeline.lane.qualified', fallback: 'Qualified' },
    },
    { value: 'won', label: 'Won' },
  ],
  position: 'position',
  positionKind: 'integer',
  sort: ['position', 'id'],
  titleField: 'name',
  cardFields: ['amount'],
  pageSize: 25,
  movable: true,
} as const

/** The calendar entry served for `Visit`. */
export const calendarEntry = {
  id: 'resource-views.visits',
  type: 'resource-calendar',
  typeVersion: 1,
  path: '/views/visits',
  title: 'Visits',
  nav: { group: 'Sales', icon: 'calendar', order: 2 },
  resource: 'Visit',
  primaryKey: 'id',
  start: 'starts_at',
  end: 'ends_at',
  endNullable: true,
  allDay: false,
  titleField: 'title',
  cardFields: [],
  views: ['month', 'week'],
  weekStartsOn: 1,
  slotMinutes: 30,
  pageSize: 100,
  maxEvents: 500,
  movable: true,
} as const

/** A manifest with both resources and both entries; `extra` replaces top-level members. */
export function viewManifest(
  extra: { resources?: ResourceDescriptor[]; screens?: unknown[] } = {},
): Record<string, unknown> {
  const base = JSON.parse(JSON.stringify(manifest)) as { resources: ResourceDescriptor[] }
  return {
    ...base,
    resources: extra.resources ?? [...base.resources, dealResource, visitResource],
    screensVersion: 1,
    screens: extra.screens ?? [boardEntry, calendarEntry],
  }
}

/** Three deals per lane by default: `d-lead-1` … with positions 1024, 2048, 3072. */
export function makeDeals(
  perLane = 3,
  lanes: readonly string[] = ['lead', 'qualified', 'won'],
): DealRow[] {
  return lanes.flatMap((stage) =>
    Array.from({ length: perLane }, (_, i) => ({
      id: `d-${stage}-${i + 1}`,
      name: `${stage} deal ${i + 1}`,
      amount: (i + 1) * 100,
      stage,
      position: (i + 1) * 1024,
    })),
  )
}

/** Sort rows by the framework's `sort=` keys (nulls last). */
function sortRows<T extends Record<string, unknown>>(rows: T[], sort: string | null): T[] {
  if (sort === null) return rows
  const keys = sort.split(',')
  return [...rows].sort((a, b) => {
    for (const key of keys) {
      const desc = key.startsWith('-')
      const name = desc ? key.slice(1) : key
      const x = a[name]
      const y = b[name]
      if (x === y) continue
      if (x === null || x === undefined) return 1
      if (y === null || y === undefined) return -1
      const order = x < y ? -1 : 1
      return desc ? -order : order
    }
    return 0
  })
}

function page<T extends Record<string, unknown>>(rows: T[], url: URL): Response {
  const q = url.searchParams
  const number = Number(q.get('page[number]') ?? '1')
  const size = Number(q.get('page[size]') ?? '25')
  const sorted = sortRows(rows, q.get('sort'))
  const data = sorted.slice((number - 1) * size, number * size)
  return json({
    data,
    meta: { page: { number, size, total: rows.length, hasMore: number * size < rows.length } },
  })
}

export function viewServer(): ViewServer {
  const server: ViewServer = {
    calls: [],
    writes: [],
    deals: makeDeals(),
    visits: [],
    manifest: viewManifest(),
    inFlight: 0,
    peakInFlight: 0,
    listDelay: 0,
    fetch: async (input, init) => {
      const url = new URL(String(input), 'http://app.test')
      const method = init?.method ?? 'GET'
      server.calls.push(`${method} ${url.pathname}${url.search}`)
      const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined
      const requestHeaders: Record<string, string> = {}
      new Headers(init?.headers).forEach((value, key) => {
        requestHeaders[key] = value
      })
      const own = await server.respond?.(url, method, body, requestHeaders)
      if (own !== undefined) return own
      switch (`${method} ${url.pathname}`) {
        case 'GET /api/auth/me':
          return json({ actor: { id: 'u1', type: 'user', roles: ['admin'] } })
        case 'GET /api/auth/user':
          return problem(404, 'not_found')
        case 'GET /.well-known/strutvane.json':
          return json(server.manifest)
        case 'GET /api/deals':
        case 'GET /api/visits': {
          server.inFlight += 1
          server.peakInFlight = Math.max(server.peakInFlight, server.inFlight)
          try {
            if (server.listDelay > 0) await new Promise((r) => setTimeout(r, server.listDelay))
            if (url.pathname === '/api/visits')
              return page(server.visits as unknown as Record<string, unknown>[], url)
            const stage = url.searchParams.get('filter[stage][eq]')
            const rows = server.deals.filter((d) => stage === null || d.stage === stage)
            return page(rows as unknown as Record<string, unknown>[], url)
          } finally {
            server.inFlight -= 1
          }
        }
      }
      const write = /^\/api\/(deals|visits)\/([^/]+)$/.exec(url.pathname)
      if (method === 'PATCH' && write) {
        const headers: Record<string, string> = {}
        new Headers(init?.headers).forEach((value, key) => {
          headers[key] = value
        })
        const values = (body ?? {}) as Record<string, unknown>
        server.writes.push({ path: url.pathname, headers, body: values })
        const id = decodeURIComponent(write[2] ?? '')
        const rows = (write[1] === 'deals' ? server.deals : server.visits) as unknown as Record<
          string,
          unknown
        >[]
        const row = rows.find((r) => r['id'] === id)
        if (row === undefined) return problem(404, 'not_found')
        Object.assign(row, values)
        return json({ data: { ...row } })
      }
      return problem(404, 'not_found')
    },
  }
  return server
}
