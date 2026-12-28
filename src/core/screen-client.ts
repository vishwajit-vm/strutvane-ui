/**
 * The HTTP side of admin screens (hub RFC-0016 §3.2, §3.5, §3.6, §3.7 "Requests"): GET-only
 * requests to same-site endpoints, and the readers that turn each response into a checked shape.
 *
 * - **Same site only.** An endpoint is resolved against the origin the manifest came from, never
 *   another: it must pass `isSameSitePath` again here, and the resolved URL must keep that origin
 *   and exactly that path (a parser that normalised anything is refused). So a forged manifest
 *   can't send the session to another host (the page CSP's `connect-src 'self'` is the second
 *   layer).
 * - **Only declared parameters** reach this client (callers build them from the entry); names
 *   must be plain identifiers or the request is refused before it is sent.
 * - **Reads are retried** on no answer or a 5xx other than 503 (a 503 asks to come back later:
 *   the screen shows Retry). Problems are typed like every other request (`ApiProblemError`), with
 *   the server's `Retry-After` kept for 429 and 503.
 * - **Responses are untrusted**: a 2xx with the wrong shape is an `internal_error` problem, never
 *   a crash in a component.
 *
 * @module
 */
import type { Problem } from '@strutvane/framework/contracts'
import {
  ApiProblemError,
  INTERNAL_ERROR_CODE,
  networkProblem,
  problemFromResponse,
} from './problems.ts'
import { readDataKey, rowKeyText, type ScreenRow } from './screen-data.ts'
import { cleanText } from './screen-parse.ts'
import { isSameSitePath, SCREEN_PARAM_PATTERN } from './screens.ts'

/** A failed screen request: the problem, plus the server's `Retry-After` when it sent one. */
export class ScreenProblemError extends ApiProblemError {
  /** Milliseconds to wait before asking again (from `Retry-After`), if the server said. */
  readonly retryAfterMs: number | undefined
  /**
   * The UI made this problem itself (a refused endpoint, a body of the wrong shape): asking again
   * can't help, so it is never retried.
   */
  readonly local: boolean
  constructor(
    problem: Problem,
    retryAfterMs?: number,
    options?: ErrorOptions & { readonly local?: boolean },
  ) {
    super(problem, options)
    this.retryAfterMs = retryAfterMs
    this.local = options?.local === true
  }
}

/** Longest wait taken from a `Retry-After` header (an hour): a bigger value is capped. */
export const MAX_RETRY_AFTER_MS = 3_600_000

/**
 * A `Retry-After` header in milliseconds: delta-seconds or an HTTP date, capped at an hour.
 * `undefined` for a missing or malformed value.
 *
 * @example
 * parseRetryAfter('30') // 30000
 */
export function parseRetryAfter(
  header: string | null,
  now: number = Date.now(),
): number | undefined {
  if (header === null) return undefined
  const value = header.trim()
  if (/^\d{1,9}$/.test(value)) return Math.min(Number(value) * 1000, MAX_RETRY_AFTER_MS)
  const date = Date.parse(value)
  if (Number.isNaN(date)) return undefined
  return Math.min(Math.max(0, date - now), MAX_RETRY_AFTER_MS)
}

/** The wait a failed request asks for, if any (`Retry-After`). */
export function retryAfterOf(error: unknown): number | undefined {
  return error instanceof ScreenProblemError ? error.retryAfterMs : undefined
}

/** Largest response body a screen reads (about 5 MB of text); a bigger one is refused. */
export const MAX_BODY_CHARACTERS = 5_000_000

/** Options for {@link createScreenClient}. */
export interface ScreenClientOptions {
  /** The manifest's URL: endpoints resolve against its origin, and only that one. */
  readonly manifestUrl: string
  readonly fetch?: typeof globalThis.fetch
  readonly credentials?: RequestCredentials
  /**
   * Extra headers for every request (an `Authorization` header). Pass them only when the manifest
   * is served by the API's own origin: `<StrutvaneApp>` leaves them out otherwise, so a manifest on
   * another host (a CDN) never receives the API's token.
   */
  readonly headers?: Readonly<Record<string, string>> | (() => Readonly<Record<string, string>>)
  /** How many times a read is retried after no answer or a 5xx (not 503). Default 2. */
  readonly readRetries?: number
  /** Wait before retry number `attempt`, in ms. Default `300 * attempt`. */
  readonly retryDelay?: (attempt: number) => number
  /** Sleep between retries (tests pass an instant one). */
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
}

/** GET-only access to a screen's endpoints. */
export interface ScreenClient {
  /** The only origin requests go to. */
  readonly origin: string
  /**
   * GET a same-site endpoint with query parameters; the parsed JSON body. Throws
   * {@link ScreenProblemError} for HTTP and network failures, a refused endpoint or parameter, and
   * a body that is not JSON.
   */
  get(
    endpoint: string,
    params?: Readonly<Record<string, string>>,
    signal?: AbortSignal,
  ): Promise<unknown>
}

function sleepFor(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason)
      return
    }
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer)
        reject(signal.reason)
      },
      { once: true },
    )
  })
}

/** A problem for a 2xx (or a request) with the wrong shape: `internal_error`, never a crash. */
export function unexpectedScreenResponse(detail: string): ScreenProblemError {
  return new ScreenProblemError(
    {
      type: 'about:blank',
      title: 'Unexpected response',
      status: 500,
      code: INTERNAL_ERROR_CODE,
      detail,
    },
    undefined,
    { local: true },
  )
}

/** A request the UI refuses to send (the entry or a value broke the same-site rules). */
function refused(detail: string): ScreenProblemError {
  return new ScreenProblemError(
    {
      type: 'about:blank',
      title: 'Request refused',
      status: 400,
      code: 'invalid_screen_request',
      detail,
    },
    undefined,
    { local: true },
  )
}

/** A filled endpoint is still a same-site path with only encoded segments (`%XX` allowed). */
function isFilledPath(path: string): boolean {
  if (path.length > 1000 || !path.startsWith('/') || path.startsWith('//')) return false
  return path
    .slice(1)
    .split('/')
    .every(
      (s) => s !== '' && s !== '.' && s !== '..' && /^(?:[A-Za-z0-9._~-]|%[0-9A-F]{2})+$/.test(s),
    )
}

/**
 * Create the client for one manifest origin.
 *
 * @example
 * const client = createScreenClient({ manifestUrl: 'https://app.example/.well-known/strutvane.json' })
 * await client.get('/api/_dashboards/sales')
 */
export function createScreenClient(options: ScreenClientOptions): ScreenClient {
  const origin = new URL(options.manifestUrl).origin
  const doFetch =
    options.fetch ??
    ((input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init))
  const retries = Math.max(0, Math.floor(options.readRetries ?? 2))
  const delay = options.retryDelay ?? ((attempt: number) => 300 * attempt)
  const sleep = options.sleep ?? sleepFor

  async function once(url: string, signal: AbortSignal | undefined): Promise<unknown> {
    const extra =
      typeof options.headers === 'function' ? options.headers() : (options.headers ?? {})
    let response: Response
    try {
      response = await doFetch(url, {
        method: 'GET',
        headers: { accept: 'application/json, application/problem+json', ...extra },
        // A redirect would take the request (and its credentials) to a path, or a host, the entry
        // never declared: refused, like any other off-site endpoint.
        redirect: 'error',
        ...(signal ? { signal } : {}),
        ...(options.credentials ? { credentials: options.credentials } : {}),
      })
    } catch (cause) {
      if (signal?.aborted) throw cause
      throw new ScreenProblemError(networkProblem(), undefined, { cause })
    }
    if (!response.ok) {
      const wait = parseRetryAfter(response.headers.get('retry-after'))
      throw new ScreenProblemError(await problemFromResponse(response), wait)
    }
    const declared = Number(response.headers.get('content-length') ?? '0')
    if (declared > MAX_BODY_CHARACTERS)
      throw unexpectedScreenResponse('The response is larger than a screen reads.')
    let body: string
    try {
      body = await response.text()
    } catch (cause) {
      if (signal?.aborted) throw cause
      throw new ScreenProblemError(networkProblem(), undefined, { cause })
    }
    if (body.length > MAX_BODY_CHARACTERS)
      throw unexpectedScreenResponse('The response is larger than a screen reads.')
    try {
      return JSON.parse(body) as unknown
    } catch {
      throw unexpectedScreenResponse('The response body is not valid JSON.')
    }
  }

  return {
    origin,
    async get(endpoint, params = {}, signal) {
      // A filled detail endpoint carries `%XX` escapes; every other one is a plain same-site path.
      if (!isSameSitePath(endpoint) && !isFilledPath(endpoint))
        throw refused('The screen endpoint is not a same-site path.')
      const url = new URL(endpoint, origin)
      if (url.origin !== origin || url.pathname !== endpoint)
        throw refused('The screen endpoint does not stay on this site.')
      for (const [name, value] of Object.entries(params)) {
        if (!SCREEN_PARAM_PATTERN.test(name)) throw refused(`"${name}" is not a parameter name.`)
        url.searchParams.set(name, value)
      }
      const target = url.href
      for (let attempt = 0; ; attempt++) {
        try {
          return await once(target, signal)
        } catch (error) {
          const retryable =
            error instanceof ScreenProblemError &&
            !error.local &&
            (error.problem.status === 0 ||
              (error.problem.status >= 500 && error.problem.status !== 503))
          if (!retryable || attempt >= retries || signal?.aborted) throw error
          await sleep(delay(attempt + 1), signal)
        }
      }
    },
  }
}

// ─── Response readers ───────────────────────────────────────────────────────────────────────────

const isRec = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/** One page of a timeline list (RFC-0016 §3.5: the framework's `ListResult`). */
export interface TimelinePage {
  readonly rows: readonly ScreenRow[]
  /** Rows left out because their key can't identify them (empty, `.`, `..`, missing). */
  readonly dropped: number
  readonly hasMore: boolean
  /** The opaque cursor for the next page, exactly as sent. */
  readonly nextCursor?: string
}

/**
 * Read a list response: `{ data: [row…], meta: { page: { hasMore, nextCursor } } }`. Every row
 * must be an object; one without a usable row key (see `rowKeyText`) is left out and counted.
 * `hasMore` counts only with a cursor. Rows beyond `limit` (at most 100) are ignored. Anything
 * else is an `internal_error` problem.
 *
 * @example
 * readTimelinePage({ data: [{ id: 'a' }], meta: { page: { size: 50, hasMore: false } } }, 'id')
 */
export function readTimelinePage(body: unknown, rowKey: string, limit: number = 100): TimelinePage {
  if (!isRec(body) || !Array.isArray(body['data']))
    throw unexpectedScreenResponse('Expected { data: [...] }.')
  const rows: ScreenRow[] = []
  let dropped = 0
  // Never more rows than asked for (at most 100): a server that sends more can't grow the page.
  for (const row of body['data'].slice(0, Math.max(1, Math.min(limit, 100)))) {
    if (!isRec(row)) throw unexpectedScreenResponse('A row is not an object.')
    // A row whose key is missing, empty, `.` or `..` can be neither opened nor merged (L8): it is
    // left out, never a reason to blank the whole page.
    if (rowKeyText(readDataKey(row, rowKey)) === undefined) dropped += 1
    else rows.push(row)
  }
  const meta = body['meta']
  const page = isRec(meta) && isRec(meta['page']) ? meta['page'] : {}
  const cursor = page['nextCursor']
  const nextCursor =
    typeof cursor === 'string' && cursor !== '' && cursor.length <= 1000 ? cursor : undefined
  return {
    rows,
    dropped,
    hasMore: page['hasMore'] === true && nextCursor !== undefined,
    ...(nextCursor !== undefined ? { nextCursor } : {}),
  }
}

/**
 * Read a detail response: `{ data: { … } }`.
 *
 * @example
 * readDetailRow({ data: { id: 'a', summary: 'select 1' } })
 */
export function readDetailRow(body: unknown): ScreenRow {
  if (!isRec(body) || !isRec(body['data']))
    throw unexpectedScreenResponse('Expected { data: { … } }.')
  return body['data']
}

/** How a widget is drawn. */
export type WidgetDisplay = 'stat' | 'line' | 'bar' | 'table'

/** One widget of a `widget-grid` layout (RFC-0016 §3.6). */
export interface GridWidget {
  readonly name: string
  readonly display: WidgetDisplay
  readonly label: string
  readonly description: string | null
  /** Grid columns, 1–12. */
  readonly span: number
  /** Periods the widget accepts; the first is its default. May be empty. */
  readonly periods: readonly string[]
  readonly format: 'number' | 'currency' | 'percent'
  /** Same-site data path, no query string. */
  readonly href: string
}

/** A checked layout: the widgets that could be read, and how many were dropped. */
export interface GridLayout {
  readonly widgets: readonly GridWidget[]
  readonly dropped: number
}

const WIDGET_NAME = /^[a-z][a-z0-9_-]{0,63}$/
const PERIOD = /^[1-9][0-9]{0,3}[hdwmy]$/
const DISPLAYS: ReadonlySet<string> = new Set(['stat', 'line', 'bar', 'table'])
/** dashboards 0.1 sends `kind` only: `stat` → stat, `trend` → line, `table` → table. */
const KIND_DISPLAY: Readonly<Record<string, WidgetDisplay>> = Object.freeze({
  stat: 'stat',
  trend: 'line',
  table: 'table',
})

function readWidget(raw: unknown): GridWidget | undefined {
  if (!isRec(raw)) return undefined
  const { name, display, kind, span, periods, format, href } = raw
  if (typeof name !== 'string' || !WIDGET_NAME.test(name)) return undefined
  const shown =
    typeof display === 'string'
      ? DISPLAYS.has(display)
        ? (display as WidgetDisplay)
        : undefined
      : typeof kind === 'string' && Object.hasOwn(KIND_DISPLAY, kind)
        ? KIND_DISPLAY[kind]
        : undefined
  if (shown === undefined) return undefined
  const label = cleanText(raw['label'], 80)
  if (label === undefined) return undefined
  const description =
    raw['description'] === null ? null : (cleanText(raw['description'], 200) ?? null)
  if (typeof span !== 'number' || !Number.isInteger(span) || span < 1 || span > 12) return undefined
  if (
    !Array.isArray(periods) ||
    periods.length > 20 ||
    !periods.every((p) => typeof p === 'string' && PERIOD.test(p)) ||
    new Set(periods).size !== periods.length
  )
    return undefined
  if (format !== 'number' && format !== 'currency' && format !== 'percent') return undefined
  if (!isSameSitePath(href)) return undefined
  return {
    name,
    display: shown,
    label,
    description,
    span,
    periods: periods as string[],
    format,
    href,
  }
}

/** Most widgets drawn on one page. */
export const MAX_WIDGETS = 50

/**
 * Read a layout response (`{ version: 1, widgets: [...] }`, dashboards' `DashboardView`). A
 * malformed widget is dropped (counted in `dropped`), never a reason to blank the page; repeated
 * names keep the first. A body that is not a version-1 layout is an `internal_error` problem.
 *
 * @example
 * readGridLayout({ version: 1, widgets: [{ name: 'revenue', kind: 'stat', … }] }).widgets[0]?.display // 'stat'
 */
export function readGridLayout(body: unknown): GridLayout {
  if (!isRec(body) || body['version'] !== 1 || !Array.isArray(body['widgets']))
    throw unexpectedScreenResponse('Expected { version: 1, widgets: [...] }.')
  const widgets: GridWidget[] = []
  const names = new Set<string>()
  let dropped = 0
  for (const raw of body['widgets'].slice(0, MAX_WIDGETS)) {
    const widget = readWidget(raw)
    if (widget === undefined || names.has(widget.name)) {
      dropped += 1
      continue
    }
    names.add(widget.name)
    widgets.push(widget)
  }
  dropped += Math.max(0, body['widgets'].length - MAX_WIDGETS)
  return { widgets, dropped }
}

/** A `stat` widget's data. */
export interface StatValue {
  readonly kind: 'stat'
  readonly value: number | null
  readonly previous: number | null
  /** `(value - previous) / |previous|`, or `null`. */
  readonly change: number | null
}

/** One bucket of a trend. */
export interface TrendPointValue {
  /** Bucket start, ISO 8601. */
  readonly start: string
  readonly value: number | null
}

/** A `trend` widget's data (drawn as `line` or `bar`). */
export interface TrendValue {
  readonly kind: 'trend'
  readonly points: readonly TrendPointValue[]
}

/** One row of a top-N table. */
export interface TableRowValue {
  readonly key: string | null
  readonly value: number | null
}

/** A `table` widget's data. */
export interface TableValue {
  readonly kind: 'table'
  readonly rows: readonly TableRowValue[]
  readonly truncated: boolean
}

/** A widget's checked data. */
export type WidgetValue = StatValue | TrendValue | TableValue

const num = (v: unknown): number | null | undefined =>
  v === null ? null : typeof v === 'number' && Number.isFinite(v) ? v : undefined

/** The data kind each display draws. */
const DISPLAY_KIND: Readonly<Record<WidgetDisplay, WidgetValue['kind']>> = Object.freeze({
  stat: 'stat',
  line: 'trend',
  bar: 'trend',
  table: 'table',
})

/** Most trend points or table rows drawn. */
export const MAX_POINTS = 1000

/**
 * Read a widget's data (dashboards' `WidgetData`) for a widget drawn as `display`. A `kind` that
 * doesn't fit the display, or a malformed body, is an `internal_error` problem (the card shows
 * `ui.screen.widgetError`).
 *
 * @example
 * readWidgetValue({ version: 1, kind: 'stat', value: 12, previous: 10, change: 0.2, … }, 'stat')
 */
export function readWidgetValue(body: unknown, display: WidgetDisplay): WidgetValue {
  const bad = () => unexpectedScreenResponse('The widget data does not fit the widget.')
  if (!isRec(body) || body['version'] !== 1) throw bad()
  if (body['kind'] !== DISPLAY_KIND[display]) throw bad()
  if (body['kind'] === 'stat') {
    const value = num(body['value'])
    const previous = body['previous'] === undefined ? null : num(body['previous'])
    const change = body['change'] === undefined ? null : num(body['change'])
    if (value === undefined || previous === undefined || change === undefined) throw bad()
    return { kind: 'stat', value, previous, change }
  }
  if (body['kind'] === 'trend') {
    const raw = body['points']
    if (!Array.isArray(raw) || raw.length > MAX_POINTS) throw bad()
    const points = raw.map((p) => {
      if (!isRec(p) || typeof p['start'] !== 'string' || p['start'].length > 40) throw bad()
      const value = num(p['value'])
      if (value === undefined) throw bad()
      return { start: p['start'], value }
    })
    return { kind: 'trend', points }
  }
  const raw = body['rows']
  if (!Array.isArray(raw) || raw.length > MAX_POINTS || typeof body['truncated'] !== 'boolean')
    throw bad()
  const rows = raw.map((r) => {
    if (!isRec(r)) throw bad()
    const key = r['key'] === null ? null : typeof r['key'] === 'string' ? r['key'] : undefined
    const value = num(r['value'])
    if (key === undefined || value === undefined) throw bad()
    return { key, value }
  })
  return { kind: 'table', rows, truncated: body['truncated'] }
}

/**
 * The page-level period options (RFC-0016 §3.6, §8 answer 6): the periods that EVERY widget with
 * periods lists, in the first such widget's order. Empty when no widget has periods or none is
 * shared (then each widget keeps its own control).
 *
 * @example
 * sharedPeriods([{ periods: ['30d', '7d'] }, { periods: ['7d', '30d', '1y'] }]) // ['30d', '7d']
 */
export function sharedPeriods(widgets: readonly Pick<GridWidget, 'periods'>[]): string[] {
  const withPeriods = widgets.filter((w) => w.periods.length > 0)
  const [first, ...rest] = withPeriods
  if (first === undefined) return []
  return first.periods.filter((p) => rest.every((w) => w.periods.includes(p)))
}

/** Runs async tasks with at most `max` at once (widget requests, RFC-0016 §3.6). */
export interface Limiter {
  /** Run `task` when a slot is free; its result. A task that rejects frees its slot too. */
  run<T>(task: () => Promise<T>): Promise<T>
  /** Tasks running now (for tests). */
  readonly active: number
}

/**
 * A concurrency limiter: at most `max` tasks run at once, the rest wait in order.
 *
 * @example
 * const limit = createLimiter(4)
 * await Promise.all(widgets.map((w) => limit.run(() => load(w))))
 */
export function createLimiter(max: number): Limiter {
  const slots = Math.max(1, Math.floor(max))
  let active = 0
  const waiting: (() => void)[] = []
  // A finished task hands its slot straight to the next waiter (no decrement), so a new caller
  // can never slip in between and run one task too many.
  const release = () => {
    const next = waiting.shift()
    if (next) next()
    else active -= 1
  }
  return {
    get active() {
      return active
    },
    async run<T>(task: () => Promise<T>): Promise<T> {
      if (active >= slots) await new Promise<void>((resolve) => waiting.push(resolve))
      else active += 1
      try {
        return await task()
      } finally {
        release()
      }
    },
  }
}
