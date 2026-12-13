/**
 * The data rules of a `table-timeline` screen (hub RFC-0016 §3.5), framework-free:
 * reading rows, filling the detail endpoint, the filter state kept in the page's query string,
 * the request parameters, drill-down links and merging polled rows.
 *
 * Every rule fails closed:
 * - **Rows are read with own-property lookups only** (`Object.hasOwn`), so a data key can never
 *   reach `__proto__`, `constructor` or a getter on the prototype chain.
 * - **The `{rowKey}` placeholder is filled only with a usable value** (open item L8 of the
 *   framework's security review): a string or finite number whose text is not empty, `.` or `..`
 *   and at most 200 characters, encoded with `encodeURIComponent`. Without this check a row whose
 *   key is `..` would turn `/api/entries/{id}` into `/api/entries/..`, which every URL parser
 *   normalises to `/api`: a request to a different endpoint than the one declared.
 * - **Only declared parameters are sent.** A filter value from the page's URL is kept only when
 *   the screen declares that filter; an `enum` value only when it is a declared option; a `text`
 *   value cut to its `maxLength`. The server checks again (a hand-edited URL gets its 400/422).
 * - **Links are built only from a screen's validated path** and its declared filters, with values
 *   URL-encoded by `URLSearchParams`; never from a URL found in the data.
 *
 * @module
 */
import {
  PERIOD_PATTERN,
  type ScreenField,
  type ScreenLink,
  type TableTimelineScreen,
  type UiScreen,
} from './screens.ts'

/** A row of a screen's list or detail: a JSON object. */
export type ScreenRow = Readonly<Record<string, unknown>>

/** The UI query parameter that keeps the chosen time range (never a declared param: they start with a letter). */
export const RANGE_QUERY_PARAM = '_range'

const isRec = (v: unknown): v is ScreenRow =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/**
 * The value at a dotted data key (`content.sql`), read with own-property lookups only, or
 * `undefined` when any step is missing or not an object.
 *
 * @example
 * readDataKey({ content: { sql: 'select 1' } }, 'content.sql') // 'select 1'
 * readDataKey({}, '__proto__') // undefined
 */
export function readDataKey(row: unknown, key: string): unknown {
  let current: unknown = row
  for (const segment of key.split('.')) {
    if (!isRec(current) || !Object.hasOwn(current, segment)) return undefined
    current = current[segment]
  }
  return current
}

/** Longest placeholder value put into a path. */
const MAX_KEY_LENGTH = 200

/**
 * A row key as path-segment text, or `undefined` when it can't identify a row safely: not a
 * string or finite number, empty, `.`, `..`, longer than 200 characters, or holding anything but
 * unreserved URL characters `[A-Za-z0-9._~-]` (L8).
 *
 * @example
 * rowKeyText(42) // '42'
 * rowKeyText('..') // undefined
 */
export function rowKeyText(value: unknown): string | undefined {
  const text =
    typeof value === 'string'
      ? value
      : typeof value === 'number' && Number.isFinite(value)
        ? String(value)
        : undefined
  if (text === undefined || text === '.' || text === '..') return undefined
  // Unreserved characters only (ids, uuids, ulids, numbers): nothing that a proxy hop that decodes
  // `%2F` or `%5C`, or decodes twice, could turn into a path separator.
  if (text.length > MAX_KEY_LENGTH || !/^[A-Za-z0-9._~-]+$/.test(text)) return undefined
  return text
}

/**
 * The detail endpoint with its `{rowKey}` segment filled, or `undefined` when the value is refused
 * (see {@link rowKeyText}: empty, `.`, `..`, too long, or not unreserved characters only). The
 * value is still encoded as ONE segment (defence in depth: a no-op for the characters allowed).
 *
 * @example
 * fillEndpoint('/api/entries/{id}', 'id', '0193-x') // '/api/entries/0193-x'
 * fillEndpoint('/api/entries/{id}', 'id', '..') // undefined
 * fillEndpoint('/api/entries/{id}', 'id', 'a/b') // undefined
 */
export function fillEndpoint(
  template: string,
  placeholder: string,
  value: unknown,
): string | undefined {
  const text = rowKeyText(value)
  if (text === undefined) return undefined
  let encoded: string
  try {
    // `encodeURIComponent` leaves `!'()*` as they are; escape them too, so the segment holds only
    // unreserved characters and `%XX` escapes, which no URL parser rewrites.
    encoded = encodeURIComponent(text).replace(
      /[!'()*]/g,
      (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
    )
  } catch {
    return undefined
  }
  const segments = template.split('/')
  return segments.map((s) => (s === `{${placeholder}}` ? encoded : s)).join('/')
}

/** The filter state of a timeline page: declared filter values and the chosen time range. */
export interface TimelineQuery {
  /** Declared filter params → value (never empty). */
  readonly filters: Readonly<Record<string, string>>
  /** The chosen time-range preset (`24h`), when the screen offers one. */
  readonly range?: string
}

/** Keep only what the screen declares: declared params, enum options, text cut to `maxLength`. */
export function cleanFilters(
  screen: TableTimelineScreen,
  values: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  const out: Record<string, string> = {}
  for (const filter of screen.filters) {
    if (!Object.hasOwn(values, filter.param)) continue
    const value = values[filter.param]
    if (value === undefined || value === '') continue
    if (filter.kind === 'enum') {
      if (filter.options.some((o) => o.value === value)) out[filter.param] = value
    } else {
      const cut = [...value].slice(0, filter.maxLength).join('')
      if (cut.trim() !== '') out[filter.param] = cut
    }
  }
  return out
}

/**
 * Read the timeline state from the page's query string (`?type=query&request_id=…`). Anything
 * undeclared is ignored.
 *
 * @example
 * readTimelineQuery(inspector, '?type=query&evil=1') // { filters: { type: 'query' } }
 */
export function readTimelineQuery(screen: TableTimelineScreen, search: string): TimelineQuery {
  const params = new URLSearchParams(search)
  const raw: Record<string, string> = {}
  for (const filter of screen.filters) {
    const value = params.get(filter.param)
    if (value !== null) raw[filter.param] = value
  }
  const range = params.get(RANGE_QUERY_PARAM)
  const presets = screen.timeRange?.presets ?? []
  return {
    filters: cleanFilters(screen, raw),
    ...(range !== null && presets.includes(range) ? { range } : {}),
  }
}

/**
 * The page's query string for a timeline state (without `?`), declared filters in the screen's
 * order, so one state always gives one URL.
 *
 * @example
 * timelineSearch(inspector, { filters: { type: 'query' } }) // 'type=query'
 */
export function timelineSearch(screen: TableTimelineScreen, query: TimelineQuery): string {
  const params = new URLSearchParams()
  const filters = cleanFilters(screen, query.filters)
  for (const filter of screen.filters) {
    const value = filters[filter.param]
    if (value !== undefined) params.set(filter.param, value)
  }
  if (query.range !== undefined && (screen.timeRange?.presets ?? []).includes(query.range))
    params.set(RANGE_QUERY_PARAM, query.range)
  return params.toString()
}

/** The params any tab sets: the ones tabs control. */
function tabParams(screen: TableTimelineScreen): Set<string> {
  return new Set((screen.tabs ?? []).flatMap((tab) => Object.keys(tab.filters)))
}

/**
 * The active tab: the first one whose presets equal the current values of every tab-controlled
 * param (an "All" tab with no presets is active when none of them is set). `undefined` when no
 * tab matches (a hand-picked filter combination).
 *
 * @example
 * activeTab(inspector, { type: 'query' })?.id // 'queries'
 */
export function activeTab(
  screen: TableTimelineScreen,
  filters: Readonly<Record<string, string>>,
): string | undefined {
  const controlled = tabParams(screen)
  return screen.tabs?.find((tab) =>
    [...controlled].every((name) => (tab.filters[name] ?? '') === (filters[name] ?? '')),
  )?.id
}

/**
 * The filters after choosing a tab: its presets replace every tab-controlled param; other
 * filters (a request id, a status) stay.
 *
 * @example
 * filtersForTab(inspector, { type: 'query', status: '500' }, 'exceptions') // { type: 'exception', status: '500' }
 */
export function filtersForTab(
  screen: TableTimelineScreen,
  filters: Readonly<Record<string, string>>,
  tabId: string,
): Record<string, string> {
  const tab = screen.tabs?.find((t) => t.id === tabId)
  if (tab === undefined) return { ...filters }
  const controlled = tabParams(screen)
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(filters)) if (!controlled.has(name)) out[name] = value
  return cleanFilters(screen, { ...out, ...tab.filters })
}

const UNIT_MS: Readonly<Record<string, number>> = Object.freeze({
  h: 3_600_000,
  d: 86_400_000,
  w: 604_800_000,
  m: 2_592_000_000,
  y: 31_536_000_000,
})

/**
 * The window `[now - preset, now]` as ISO 8601 instants, or `undefined` for a malformed preset.
 * Months count as 30 days and years as 365 (a time range, not a calendar).
 *
 * @example
 * presetWindow('24h', Date.parse('2026-12-13T12:00:00Z')) // { from: '2026-12-12T12:00:00.000Z', to: '2026-12-13T12:00:00.000Z' }
 */
export function presetWindow(
  preset: string,
  now: number,
): { readonly from: string; readonly to: string } | undefined {
  if (!PERIOD_PATTERN.test(preset)) return undefined
  const unit = UNIT_MS[preset.slice(-1)]
  if (unit === undefined) return undefined
  const from = now - Number(preset.slice(0, -1)) * unit
  return { from: new Date(from).toISOString(), to: new Date(now).toISOString() }
}

/**
 * The query parameters of one list request: declared filters, the time window, the page size
 * (clamped to `1…pageSize.max`) and the cursor exactly as the server sent it.
 *
 * @example
 * listParams(inspector, { filters: { type: 'query' } }, { limit: 50 }) // { type: 'query', limit: '50' }
 */
export function listParams(
  screen: TableTimelineScreen,
  query: TimelineQuery,
  page: { readonly limit: number; readonly cursor?: string | undefined },
  now: number = Date.now(),
): Record<string, string> {
  const params: Record<string, string> = { ...cleanFilters(screen, query.filters) }
  if (screen.timeRange !== undefined && query.range !== undefined) {
    const window = presetWindow(query.range, now)
    if (window !== undefined) {
      params[screen.timeRange.fromParam] = window.from
      params[screen.timeRange.toParam] = window.to
    }
  }
  const limit = Math.min(Math.max(1, Math.floor(page.limit)), screen.list.pageSize.max)
  params[screen.list.limitParam] = String(limit)
  if (page.cursor !== undefined) params[screen.list.cursorParam] = page.cursor
  return params
}

/** Whether a value counts as present for `when` and placeholders: not null, undefined or ''. */
function present(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

/** A value as filter text (strings, finite numbers and booleans), else `undefined`. */
function filterText(value: unknown): string | undefined {
  if (typeof value === 'string') return value
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (typeof value === 'boolean') return String(value)
  return undefined
}

/**
 * The in-app URL a drill-down link opens for a row, or `undefined` when the link must not show:
 * its `when` key is empty, a placeholder can't be filled, the target is not a timeline screen of
 * this manifest, or no declared filter is left.
 *
 * @example
 * linkHref(sameRequest, { requestId: 'r-1' }, screens) // '/inspector?request_id=r-1'
 */
export function linkHref(
  link: ScreenLink,
  row: ScreenRow,
  screens: readonly UiScreen[],
): string | undefined {
  if (link.when !== undefined && !present(readDataKey(row, link.when))) return undefined
  const target = screens.find((s) => s.id === link.screen)
  if (target === undefined || target.type !== 'table-timeline') return undefined
  const values: Record<string, string> = {}
  for (const [name, template] of Object.entries(link.filters)) {
    let missing = false
    const filled = template.replace(/\{([^{}]*)\}/g, (_, key: string) => {
      const text = filterText(readDataKey(row, key))
      if (text === undefined || text === '') missing = true
      return text ?? ''
    })
    if (missing) return undefined
    values[name] = filled
  }
  const filters = cleanFilters(target, values)
  if (Object.keys(filters).length !== Object.keys(link.filters).length) return undefined
  const search = timelineSearch(target, { filters })
  return search === '' ? target.path : `${target.path}?${search}`
}

/** Whether a detail field shows for this row (`showIf`). */
export function fieldVisible(field: ScreenField, row: ScreenRow): boolean {
  if (field.showIf === undefined) return true
  return filterText(readDataKey(row, field.showIf.key)) === field.showIf.equals
}

/**
 * Merge a freshly polled first page into the rows on screen: new rows (by row key) go on top, in
 * the server's order; rows already shown are updated in place; older pages stay below.
 *
 * @example
 * mergeRows(shown, fresh, 'id')
 */
export function mergeRows(
  shown: readonly ScreenRow[],
  fresh: readonly ScreenRow[],
  rowKey: string,
): ScreenRow[] {
  const keyOf = (row: ScreenRow) => rowKeyText(readDataKey(row, rowKey))
  const freshByKey = new Map<string, ScreenRow>()
  for (const row of fresh) {
    const key = keyOf(row)
    if (key !== undefined && !freshByKey.has(key)) freshByKey.set(key, row)
  }
  const shownKeys = new Set(shown.map(keyOf))
  const added = [...freshByKey].filter(([key]) => !shownKeys.has(key)).map(([, row]) => row)
  const updated = shown.map((row) => {
    const key = keyOf(row)
    return (key !== undefined && freshByKey.get(key)) || row
  })
  return [...added, ...updated]
}

/**
 * Rows in order without repeats (by row key; a row whose key is unusable is dropped, since it
 * could be neither opened nor merged).
 */
export function uniqueRows(rows: readonly ScreenRow[], rowKey: string): ScreenRow[] {
  const seen = new Set<string>()
  const out: ScreenRow[] = []
  for (const row of rows) {
    const key = rowKeyText(readDataKey(row, rowKey))
    if (key === undefined || seen.has(key)) continue
    seen.add(key)
    out.push(row)
  }
  return out
}
