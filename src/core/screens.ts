/**
 * Admin screens from the manifest (hub RFC-0016): the served `screens` and `navigation` members.
 *
 * An add-on (the inspector, dashboards…) ships no UI code. It registers each admin page with the
 * framework as a **screen entry**: a generic screen type this package draws (`table-timeline`,
 * `widget-grid`), its in-app path, its sidebar slot and the same-site JSON endpoints it reads. The
 * framework serves only the entries THIS actor may see; plain app links from its navigation
 * registry come along as `navigation`.
 *
 * The parser here is strict and denies by default, like RFC-0011's `relations`
 * (`many-to-many.ts`), because a manifest is untrusted input (a proxy, a shared cache, a buggy or
 * hostile add-on):
 * - **Absent members** (a framework before 0.5): no screens, no links; the resources work as before.
 * - **Unknown `screensVersion`**: both members are ignored, with one warning.
 * - **A malformed entry** (a bad id, path, endpoint, parameter name or data key, a label that is
 *   not text, a page size out of range…), **an unknown `type` or `typeVersion`**, or **a repeated
 *   id or path**: that entry is dropped with a warning. The manifest itself is never refused, so
 *   the resources keep working whatever an add-on sends.
 * - **Links** to a screen that is not in this manifest, and link filters the target doesn't
 *   declare, are dropped (the framework already prunes them per actor; this is the second check).
 * - **Labels** are plain text: control and invisible format characters (bidi overrides and
 *   isolates, zero-width characters) are removed and lengths are capped, so a label can't spoof
 *   the text around it. They are drawn as React text nodes, never as HTML.
 * - **Endpoints** must be same-site absolute paths (RFC-0016 §3.2): one leading `/`, plain
 *   segments, no `.`/`..`, `?`, `#`, `\` or `%`, at most 200 characters; the only placeholder is
 *   the screen's `rowKey`, as a whole segment of the detail endpoint. They are resolved only
 *   against the manifest's own origin (`screen-client.ts`).
 *
 * Known members of the two known types are checked; members this UI doesn't know are ignored (a
 * newer server may add optional ones without a new `typeVersion`, RFC-0016 §5).
 *
 * The types mirror the served shape of the framework's contract (`TableTimelineScreen`,
 * `WidgetGridScreen`, `NavigationLink` in `@strutvane/framework/contracts`, framework 0.5). They
 * were declared here while this package peered on framework `^0.4.0`; they describe the shape this
 * module hands on after validating an untrusted manifest, and stay until a separate change switches
 * to the framework's types (the same pattern as `many-to-many.ts`).
 *
 * @module
 */
import type { ResourceManifest } from '@strutvane/framework/contracts'

/** The version of the screen-entry shape this UI understands (RFC-0016 §3.1, `SCREENS_VERSION`). */
export const SCREENS_VERSION = 1

/** Where a screen sits in the sidebar. Absent = no sidebar entry (reachable by link only). */
export interface ScreenNav {
  /** Sidebar group heading, e.g. "Developer". At most 40 characters. */
  readonly group?: string
  /** Icon name, `^[a-z0-9-]{1,40}$` (Tabler names). The design draws it, or nothing. */
  readonly icon?: string
  /** Position inside its group; lower first. */
  readonly order?: number
}

/** A value format drawn as text (never HTML). */
export type ScreenValueFormat =
  | 'text'
  | 'code'
  | 'number'
  | 'duration-ms'
  | 'datetime'
  | 'badge'
  | 'id'
  | 'json'

/** One table column: a data key (`content.sql`), its label and its format. */
export interface ScreenColumn {
  readonly key: string
  readonly label: string
  readonly format: ScreenValueFormat
}

/** One field of a detail panel. */
export interface ScreenField extends ScreenColumn {
  /** Show the field only when another field equals a value (SQL only for `type = query`). */
  readonly showIf?: { readonly key: string; readonly equals: string }
}

/** One option of an `enum` filter. */
export interface ScreenFilterOption {
  readonly value: string
  readonly label: string
}

/** A filter the screen offers. `param` is the query parameter sent to the list endpoint. */
export type ScreenFilter =
  | {
      readonly kind: 'enum'
      readonly param: string
      readonly label: string
      readonly options: readonly ScreenFilterOption[]
    }
  | {
      readonly kind: 'text'
      readonly param: string
      readonly label: string
      readonly maxLength: number
    }

/** A preset of filters shown as a tab ("Queries" = `type=query`). */
export interface ScreenTab {
  readonly id: string
  readonly label: string
  readonly filters: Readonly<Record<string, string>>
}

/**
 * A drill-down link: open a screen with filters taken from a row. Values are literals or `{key}`
 * placeholders read from the row. Never a URL: the UI builds the link from the target screen's
 * validated path and its declared filters.
 */
export interface ScreenLink {
  readonly label: string
  readonly from: 'row' | 'detail'
  /** Target screen id (a screen of this manifest). */
  readonly screen: string
  readonly filters: Readonly<Record<string, string>>
  /** Show the link only when this key is not null or empty. */
  readonly when?: string
}

/** Fields every screen entry has. */
export interface ScreenBase {
  /** Stable id, namespaced by the package: `inspector`, `dashboards.sales`. */
  readonly id: string
  readonly type: string
  readonly typeVersion: number
  /** In-app path of the page, e.g. `/dashboards/sales`. */
  readonly path: string
  /** Page title (plain text). */
  readonly title: string
  /** One-line description (plain text). */
  readonly description?: string
  readonly nav?: ScreenNav
}

/** A `table-timeline` screen (type version 1, RFC-0016 §3.5). */
export interface TableTimelineScreen extends ScreenBase {
  readonly type: 'table-timeline'
  readonly typeVersion: 1
  readonly list: {
    /** Same-site path, e.g. `/_strutvane/inspector/api/entries`. */
    readonly endpoint: string
    readonly cursorParam: string
    readonly limitParam: string
    readonly pageSize: { readonly default: number; readonly max: number }
    readonly order: 'newest-first' | 'oldest-first'
  }
  /** The row member that identifies a row (and fills `{…}` in `detail.endpoint`). */
  readonly rowKey: string
  /** The row member holding the time (epoch milliseconds or ISO 8601). */
  readonly timeField: string
  readonly columns: readonly ScreenColumn[]
  readonly filters: readonly ScreenFilter[]
  readonly tabs?: readonly ScreenTab[]
  /** Time window parameters, when the endpoint supports them. Presets: `<n><h|d|w|m|y>`. */
  readonly timeRange?: {
    readonly fromParam: string
    readonly toParam: string
    readonly presets: readonly string[]
  }
  /** The detail panel. `endpoint` may hold one `{rowKey}` placeholder segment. */
  readonly detail?: { readonly endpoint: string; readonly fields: readonly ScreenField[] }
  readonly links?: readonly ScreenLink[]
  /** Poll the first page every N seconds (at least 10) while the page is visible. */
  readonly refresh?: { readonly seconds: number }
}

/** A `widget-grid` screen (type version 1, RFC-0016 §3.6). */
export interface WidgetGridScreen extends ScreenBase {
  readonly type: 'widget-grid'
  readonly typeVersion: 1
  readonly layout: { readonly endpoint: string }
  /** Re-fetch every widget every N seconds (at least 30) while the page is visible. */
  readonly refresh?: { readonly seconds: number }
}

/** A screen this UI can draw. Entries of any other type or version never get this far. */
export type UiScreen = TableTimelineScreen | WidgetGridScreen

/** A plain sidebar link from the app's navigation registry (RFC-0016 §8 answer 4). */
export interface NavigationLink {
  /** The entry's unique, stable id. */
  readonly name: string
  readonly label: string
  /** A same-site in-app path. */
  readonly path: string
  readonly icon?: string
  readonly group?: string
  readonly order: number
  /** A small count or label next to the entry. */
  readonly badge?: string | number
}

/** The screen members of a manifest, as `parseManifest` keeps them. */
export interface ManifestScreens {
  /** Validated screens, in the order the server sent them (it sorts them, RFC-0016 §3.4). */
  readonly screens?: readonly UiScreen[]
  /** Validated plain links. */
  readonly navigation?: readonly NavigationLink[]
}

/** A manifest as the UI sees it: the contract plus the validated screen members. */
export type UiManifest = ResourceManifest & ManifestScreens

// ─── Patterns and limits (the framework's, RFC-0016 §3.1–§3.3) ──────────────────────────────────

/** A screen id: `inspector`, `dashboards.sales`. At most 64 characters. */
export const SCREEN_ID_PATTERN: RegExp = /^[a-z][a-z0-9_-]*(\.[a-z0-9][a-z0-9_-]*)*$/
/** A query parameter name the UI may send. */
export const SCREEN_PARAM_PATTERN: RegExp = /^[a-z][a-z0-9_]{0,39}$/
/** An icon name (Tabler). */
export const ICON_PATTERN: RegExp = /^[a-z0-9-]{1,40}$/
/** A period: a whole number and a unit, `30d`, `12w`, `6m`. */
export const PERIOD_PATTERN: RegExp = /^[1-9][0-9]{0,3}[hdwmy]$/
const TAB_ID = /^[a-z][a-z0-9_-]{0,39}$/
const KEY_SEGMENT = /^[A-Za-z_][A-Za-z0-9_]*$/
const PATH_SEGMENT = /^[A-Za-z0-9._~-]+$/
const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype'])
const FORMATS: ReadonlySet<string> = new Set([
  'text',
  'code',
  'number',
  'duration-ms',
  'datetime',
  'badge',
  'id',
  'json',
])
const PLACEHOLDER = /\{([^{}]*)\}/g

/** Longest endpoint or in-app path. */
export const MAX_PATH_LENGTH = 200
/** Most screens and links read from one manifest; the rest are ignored with a warning. */
export const MAX_SCREENS = 200
/** Label caps, in characters (the framework's `SCREEN_TEXT_CAPS`). */
export const SCREEN_TEXT_CAPS: {
  readonly title: number
  readonly description: number
  readonly group: number
  readonly label: number
} = Object.freeze({ title: 80, description: 200, group: 40, label: 80 })

/** Control (`Cc`) and invisible format (`Cf`: bidi, zero-width) characters. */
const UNSAFE_CHARACTERS = /[\p{Cc}\p{Cf}]/gu

/**
 * Plain, single-line, bounded text: control and format characters removed (bidi overrides and
 * isolates can't reorder the text around a label), whitespace collapsed, at most `cap`
 * characters (`…` when cut). `undefined` when nothing is left. Never HTML-escaped: it is data,
 * drawn as a text node.
 *
 * @example
 * cleanText('Sales‮ report', 80) // 'Sales report'
 */
export function cleanText(value: unknown, cap: number): string | undefined {
  if (typeof value !== 'string') return undefined
  // Cut first (a multi-megabyte label costs nothing), with room for removed characters.
  const text = value
    .slice(0, cap * 4)
    .replace(UNSAFE_CHARACTERS, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (text === '') return undefined
  const characters = [...text]
  return characters.length <= cap ? text : `${characters.slice(0, cap - 1).join('')}…`
}

/**
 * Whether `value` is a same-site absolute path (RFC-0016 §3.2): it starts with exactly one `/`,
 * every segment is `[A-Za-z0-9._~-]+` (never `.` or `..`), at most 200 characters, so no `?`,
 * `#`, `\`, `%`, scheme or host can appear. With `placeholder`, a whole segment may also be
 * `{placeholder}`.
 *
 * @example
 * isSameSitePath('/api/_dashboards/sales') // true
 * isSameSitePath('//evil.example/x') // false
 * isSameSitePath('/api/entries/{id}', 'id') // true
 */
export function isSameSitePath(value: unknown, placeholder?: string): value is string {
  if (typeof value !== 'string' || value.length < 2 || value.length > MAX_PATH_LENGTH) return false
  if (!value.startsWith('/')) return false
  for (const segment of value.slice(1).split('/')) {
    if (segment === '.' || segment === '..') return false
    if (PATH_SEGMENT.test(segment)) continue
    if (placeholder === undefined || segment !== `{${placeholder}}`) return false
  }
  return true
}

/**
 * Whether `value` is a data key: at most 4 dotted segments of `[A-Za-z_][A-Za-z0-9_]*`, none of
 * them `__proto__`, `constructor` or `prototype` (so a key can't reach the prototype chain).
 *
 * @example
 * isDataKey('content.sql') // true
 * isDataKey('__proto__.polluted') // false
 */
export function isDataKey(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 200) return false
  const segments = value.split('.')
  return (
    segments.length <= 4 &&
    segments.every((segment) => KEY_SEGMENT.test(segment) && !FORBIDDEN_KEYS.has(segment))
  )
}

// ─── The parser ─────────────────────────────────────────────────────────────────────────────────

type Rec = Readonly<Record<string, unknown>>
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Thrown inside the parser to drop the entry being read; the message says why. */
class Drop extends Error {}

const drop = (member: string, why: string): never => {
  throw new Drop(`${member} ${why}`)
}

function text(value: unknown, member: string, cap: number): string {
  return cleanText(value, cap) ?? drop(member, 'is not text')
}

function optText(value: unknown, member: string, cap: number): string | undefined {
  return value === undefined ? undefined : text(value, member, cap)
}

function int(value: unknown, member: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max)
    drop(member, `is not a whole number from ${min} to ${max}`)
  return value as number
}

function list(value: unknown, member: string, min: number, max: number): readonly unknown[] {
  if (!Array.isArray(value) || value.length < min || value.length > max)
    drop(member, `is not a list of ${min} to ${max} entries`)
  return value as readonly unknown[]
}

function rec(value: unknown, member: string): Rec {
  if (!isRec(value)) drop(member, 'is not an object')
  return value as Rec
}

function param(value: unknown, member: string): string {
  if (typeof value !== 'string' || !SCREEN_PARAM_PATTERN.test(value))
    drop(member, 'is not a parameter name')
  return value as string
}

function dataKey(value: unknown, member: string): string {
  if (!isDataKey(value)) drop(member, 'is not a data key')
  return value as string
}

function endpoint(value: unknown, member: string, placeholder?: string): string {
  if (!isSameSitePath(value, placeholder)) drop(member, 'is not a same-site path')
  return value as string
}

/** A literal (a filter value, a tab preset): a string of at most 200 characters. */
function literal(value: unknown, member: string): string {
  if (typeof value !== 'string' || value.length > 200) drop(member, 'is not a short string')
  return value as string
}

/** An object of string values with plain-identifier keys, at most 20 entries. */
function stringRecord(value: unknown, member: string): Record<string, string> {
  const raw = rec(value, member)
  const keys = Object.keys(raw)
  if (keys.length > 20) drop(member, 'has more than 20 entries')
  // A null-prototype copy: a `__proto__` key in JSON is an own property, never a prototype.
  const out: Record<string, string> = Object.create(null) as Record<string, string>
  for (const key of keys) out[param(key, `${member} key`)] = literal(raw[key], `${member}.${key}`)
  return out
}

function nav(value: unknown): ScreenNav | undefined {
  if (value === undefined) return undefined
  const raw = rec(value, 'nav')
  const group = optText(raw['group'], 'nav.group', SCREEN_TEXT_CAPS.group)
  const icon = raw['icon']
  if (icon !== undefined && (typeof icon !== 'string' || !ICON_PATTERN.test(icon)))
    drop('nav.icon', 'is not an icon name')
  const order = raw['order']
  if (order !== undefined && (typeof order !== 'number' || !Number.isFinite(order)))
    drop('nav.order', 'is not a number')
  return {
    ...(group !== undefined ? { group } : {}),
    ...(typeof icon === 'string' ? { icon } : {}),
    ...(typeof order === 'number' ? { order } : {}),
  }
}

function column(value: unknown, member: string): ScreenColumn {
  const raw = rec(value, member)
  const format = raw['format']
  if (typeof format !== 'string' || !FORMATS.has(format)) drop(`${member}.format`, 'is not known')
  return {
    key: dataKey(raw['key'], `${member}.key`),
    label: text(raw['label'], `${member}.label`, SCREEN_TEXT_CAPS.label),
    format: format as ScreenValueFormat,
  }
}

function field(value: unknown, member: string): ScreenField {
  const base = column(value, member)
  const showIf = (value as Rec)['showIf']
  if (showIf === undefined) return base
  const raw = rec(showIf, `${member}.showIf`)
  return {
    ...base,
    showIf: {
      key: dataKey(raw['key'], `${member}.showIf.key`),
      equals: literal(raw['equals'], `${member}.showIf.equals`),
    },
  }
}

function filter(value: unknown, member: string): ScreenFilter {
  const raw = rec(value, member)
  const label = text(raw['label'], `${member}.label`, SCREEN_TEXT_CAPS.label)
  const name = param(raw['param'], `${member}.param`)
  if (raw['kind'] === 'text')
    return {
      kind: 'text',
      param: name,
      label,
      maxLength: int(raw['maxLength'], `${member}.maxLength`, 1, 1000),
    }
  if (raw['kind'] !== 'enum') drop(`${member}.kind`, 'is not enum or text')
  const seen = new Set<string>()
  const options = list(raw['options'], `${member}.options`, 1, 100).map((option, index) => {
    const at = `${member}.options[${index}]`
    const o = rec(option, at)
    const optionValue = o['value']
    if (
      typeof optionValue !== 'string' ||
      optionValue.length === 0 ||
      optionValue.length > 100 ||
      seen.has(optionValue)
    )
      drop(`${at}.value`, 'is not a unique value of 1 to 100 characters')
    seen.add(optionValue as string)
    return {
      value: optionValue as string,
      label: text(o['label'], `${at}.label`, SCREEN_TEXT_CAPS.label),
    }
  })
  return { kind: 'enum', param: name, label, options }
}

function refresh(value: unknown, min: number): { readonly seconds: number } | undefined {
  if (value === undefined) return undefined
  return { seconds: int(rec(value, 'refresh')['seconds'], 'refresh.seconds', min, 86_400) }
}

function tableTimeline(raw: Rec, base: ScreenBase): TableTimelineScreen {
  const l = rec(raw['list'], 'list')
  const cursorParam = param(l['cursorParam'], 'list.cursorParam')
  const limitParam = param(l['limitParam'], 'list.limitParam')
  const used = new Set<string>([cursorParam])
  if (used.has(limitParam)) drop('list.limitParam', 'is the same as cursorParam')
  used.add(limitParam)
  const ps = rec(l['pageSize'], 'list.pageSize')
  const max = int(ps['max'], 'list.pageSize.max', 1, 100)
  const def = int(ps['default'], 'list.pageSize.default', 1, max)
  const order = l['order']
  if (order !== 'newest-first' && order !== 'oldest-first')
    drop('list.order', 'is not newest-first or oldest-first')
  const rowKey = dataKey(raw['rowKey'], 'rowKey')
  const timeField = dataKey(raw['timeField'], 'timeField')
  const columns = list(raw['columns'], 'columns', 1, 50).map((c, i) => column(c, `columns[${i}]`))

  let timeRange: TableTimelineScreen['timeRange']
  if (raw['timeRange'] !== undefined) {
    const r = rec(raw['timeRange'], 'timeRange')
    const fromParam = param(r['fromParam'], 'timeRange.fromParam')
    const toParam = param(r['toParam'], 'timeRange.toParam')
    for (const name of [fromParam, toParam]) {
      if (used.has(name)) drop('timeRange', `uses "${name}" twice`)
      used.add(name)
    }
    const presets = list(r['presets'], 'timeRange.presets', 0, 20)
    if (presets.some((p) => typeof p !== 'string' || !PERIOD_PATTERN.test(p)))
      drop('timeRange.presets', 'holds something that is not a period')
    if (new Set(presets).size !== presets.length) drop('timeRange.presets', 'repeats a period')
    timeRange = { fromParam, toParam, presets: presets as string[] }
  }

  const filters = list(raw['filters'], 'filters', 0, 20).map((f, i) => {
    const parsed = filter(f, `filters[${i}]`)
    if (used.has(parsed.param)) drop(`filters[${i}].param`, `"${parsed.param}" is already used`)
    used.add(parsed.param)
    return parsed
  })
  const byParam = new Map(filters.map((f) => [f.param, f]))

  let tabs: ScreenTab[] | undefined
  if (raw['tabs'] !== undefined) {
    const ids = new Set<string>()
    tabs = list(raw['tabs'], 'tabs', 0, 20).map((t, i) => {
      const at = `tabs[${i}]`
      const tab = rec(t, at)
      const id = tab['id']
      if (typeof id !== 'string' || !TAB_ID.test(id) || ids.has(id))
        drop(`${at}.id`, 'is not a unique tab id')
      ids.add(id as string)
      const presets = stringRecord(tab['filters'], `${at}.filters`)
      for (const [name, preset] of Object.entries(presets)) {
        const declared = byParam.get(name)
        if (declared === undefined) drop(`${at}.filters`, `names "${name}", not a declared filter`)
        if (declared?.kind === 'enum' && !declared.options.some((o) => o.value === preset))
          drop(`${at}.filters.${name}`, 'is not one of its options')
      }
      return {
        id: id as string,
        label: text(tab['label'], `${at}.label`, SCREEN_TEXT_CAPS.label),
        filters: presets,
      }
    })
  }

  let detail: TableTimelineScreen['detail']
  if (raw['detail'] !== undefined) {
    const d = rec(raw['detail'], 'detail')
    detail = {
      endpoint: endpoint(d['endpoint'], 'detail.endpoint', rowKey),
      fields: list(d['fields'], 'detail.fields', 1, 50).map((f, i) =>
        field(f, `detail.fields[${i}]`),
      ),
    }
  }

  let links: ScreenLink[] | undefined
  if (raw['links'] !== undefined)
    links = list(raw['links'], 'links', 0, 20).map((value, i) => {
      const at = `links[${i}]`
      const link = rec(value, at)
      const from = link['from']
      if (from !== 'row' && from !== 'detail') drop(`${at}.from`, 'is not row or detail')
      if (from === 'detail' && detail === undefined)
        drop(`${at}.from`, 'is detail, but the screen has no detail panel')
      const target = link['screen']
      if (typeof target !== 'string' || target.length > 64 || !SCREEN_ID_PATTERN.test(target))
        drop(`${at}.screen`, 'is not a screen id')
      const filtersOf = stringRecord(link['filters'], `${at}.filters`)
      for (const [name, template] of Object.entries(filtersOf))
        for (const match of template.matchAll(PLACEHOLDER))
          dataKey(match[1], `${at}.filters.${name} placeholder`)
      const when = link['when'] === undefined ? undefined : dataKey(link['when'], `${at}.when`)
      return {
        label: text(link['label'], `${at}.label`, SCREEN_TEXT_CAPS.label),
        from: from as 'row' | 'detail',
        screen: target as string,
        filters: filtersOf,
        ...(when !== undefined ? { when } : {}),
      }
    })

  const polling = refresh(raw['refresh'], 10)
  return {
    ...base,
    type: 'table-timeline',
    typeVersion: 1,
    list: {
      endpoint: endpoint(l['endpoint'], 'list.endpoint'),
      cursorParam,
      limitParam,
      pageSize: { default: def, max },
      order: order as 'newest-first' | 'oldest-first',
    },
    rowKey,
    timeField,
    columns,
    filters,
    ...(tabs !== undefined ? { tabs } : {}),
    ...(timeRange !== undefined ? { timeRange } : {}),
    ...(detail !== undefined ? { detail } : {}),
    ...(links !== undefined ? { links } : {}),
    ...(polling !== undefined ? { refresh: polling } : {}),
  }
}

function widgetGrid(raw: Rec, base: ScreenBase): WidgetGridScreen {
  const layout = rec(raw['layout'], 'layout')
  const polling = refresh(raw['refresh'], 30)
  return {
    ...base,
    type: 'widget-grid',
    typeVersion: 1,
    layout: { endpoint: endpoint(layout['endpoint'], 'layout.endpoint') },
    ...(polling !== undefined ? { refresh: polling } : {}),
  }
}

/** The screen types (and their versions) this UI draws. */
const KNOWN_TYPES: ReadonlyMap<string, number> = new Map([
  ['table-timeline', 1],
  ['widget-grid', 1],
])

/** One entry, validated, or a string that says why it was dropped. */
function parseScreen(raw: unknown): UiScreen | string {
  if (!isRec(raw)) return 'is not an object'
  const type = raw['type']
  const typeVersion = raw['typeVersion']
  if (typeof type !== 'string' || !KNOWN_TYPES.has(type))
    return `has a screen type this UI doesn't draw (${JSON.stringify(String(type)).slice(0, 42)})`
  if (KNOWN_TYPES.get(type) !== typeVersion)
    return `has ${type} version ${JSON.stringify(typeVersion)}, which this UI doesn't draw`
  try {
    const id = raw['id']
    if (typeof id !== 'string' || id.length > 64 || !SCREEN_ID_PATTERN.test(id))
      drop('id', 'is not a screen id')
    const path = raw['path']
    if (!isSameSitePath(path)) drop('path', 'is not a same-site path')
    const description = optText(raw['description'], 'description', SCREEN_TEXT_CAPS.description)
    const sidebar = nav(raw['nav'])
    const base: ScreenBase = {
      id: id as string,
      type,
      typeVersion: 1,
      path: path as string,
      title: text(raw['title'], 'title', SCREEN_TEXT_CAPS.title),
      ...(description !== undefined ? { description } : {}),
      ...(sidebar !== undefined ? { nav: sidebar } : {}),
    }
    return type === 'table-timeline' ? tableTimeline(raw, base) : widgetGrid(raw, base)
  } catch (error) {
    if (error instanceof Drop) return error.message
    throw error
  }
}

/** One navigation link, validated, or why it was dropped. */
function parseLink(raw: unknown): NavigationLink | string {
  if (!isRec(raw)) return 'is not an object'
  const { name, path, icon, order, badge } = raw
  if (typeof name !== 'string' || name.length > 64 || !SCREEN_ID_PATTERN.test(name))
    return 'name is not an id'
  const label = cleanText(raw['label'], SCREEN_TEXT_CAPS.title)
  if (label === undefined) return 'label is not text'
  if (!isSameSitePath(path)) return 'path is not a same-site path'
  if (typeof order !== 'number' || !Number.isFinite(order)) return 'order is not a number'
  const group =
    raw['group'] === undefined ? undefined : cleanText(raw['group'], SCREEN_TEXT_CAPS.group)
  if (raw['group'] !== undefined && group === undefined) return 'group is not text'
  const cleanBadge =
    typeof badge === 'number' && Number.isFinite(badge)
      ? badge
      : typeof badge === 'string'
        ? cleanText(badge, 20)
        : undefined
  return {
    name,
    label,
    path,
    order,
    ...(typeof icon === 'string' && ICON_PATTERN.test(icon) ? { icon } : {}),
    ...(group !== undefined ? { group } : {}),
    ...(cleanBadge !== undefined ? { badge: cleanBadge } : {}),
  }
}

/** Same-path check, case-insensitive like the framework's duplicate rule. */
const pathKey = (path: string) => path.replace(/\/+$/, '').toLowerCase()

/**
 * Read a manifest's `screensVersion`, `screens` and `navigation` members. Never throws and never
 * refuses: what can't be used is dropped and reported through `warn`.
 *
 * - absent members → nothing;
 * - an unknown `screensVersion` → both members ignored (one warning);
 * - an entry that is malformed, of an unknown type or version, or that repeats an id or a path →
 *   dropped (one warning each);
 * - a link to a screen that isn't kept, or a link filter the target doesn't declare → dropped;
 * - navigation links that repeat a name, or whose path a screen already uses → dropped.
 *
 * @example
 * const { screens } = parseManifestScreens(rawManifest, (w) => warnings.push(w))
 */
export function parseManifestScreens(
  manifest: Rec,
  warn: (warning: string) => void,
): ManifestScreens {
  const rawScreens = manifest['screens']
  const rawNavigation = manifest['navigation']
  if (rawScreens === undefined && rawNavigation === undefined) return {}
  const version = manifest['screensVersion']
  if (version !== SCREENS_VERSION) {
    warn(
      `$.screensVersion ${JSON.stringify(version) ?? 'undefined'} is not supported (expected ${SCREENS_VERSION}); screens and navigation ignored`,
    )
    return {}
  }

  const screens: UiScreen[] = []
  if (rawScreens !== undefined) {
    if (!Array.isArray(rawScreens)) warn('$.screens is not an array; ignored')
    else {
      if (rawScreens.length > MAX_SCREENS)
        warn(`$.screens has more than ${MAX_SCREENS} entries; the rest are ignored`)
      const ids = new Set<string>()
      const paths = new Set<string>()
      rawScreens.slice(0, MAX_SCREENS).forEach((raw: unknown, index) => {
        const parsed = parseScreen(raw)
        if (typeof parsed === 'string') {
          warn(`$.screens[${index}] ${parsed}; ignored`)
          return
        }
        if (ids.has(parsed.id) || paths.has(pathKey(parsed.path))) {
          warn(`$.screens[${index}] repeats the id or path of another screen; ignored`)
          return
        }
        ids.add(parsed.id)
        paths.add(pathKey(parsed.path))
        screens.push(parsed)
      })
    }
  }

  // Second pass: links only to kept screens, with only the filters that screen declares.
  const kept = new Map(screens.map((s) => [s.id, s]))
  const pruned = screens.map((screen): UiScreen => {
    if (screen.type !== 'table-timeline' || screen.links === undefined) return screen
    const links = screen.links.flatMap((link) => {
      const target = kept.get(link.screen)
      if (target === undefined || target.type !== 'table-timeline') {
        warn(`$.screens "${screen.id}" links to "${link.screen}", not a table screen here; dropped`)
        return []
      }
      const declared = new Set(target.filters.map((f) => f.param))
      const filters: Record<string, string> = Object.create(null) as Record<string, string>
      for (const [name, value] of Object.entries(link.filters))
        if (declared.has(name)) filters[name] = value
      return [{ ...link, filters }]
    })
    return { ...screen, links }
  })

  const navigation: NavigationLink[] = []
  if (rawNavigation !== undefined) {
    if (!Array.isArray(rawNavigation)) warn('$.navigation is not an array; ignored')
    else {
      const names = new Set<string>()
      const screenPaths = new Set(pruned.map((s) => pathKey(s.path)))
      rawNavigation.slice(0, MAX_SCREENS).forEach((raw: unknown, index) => {
        const parsed = parseLink(raw)
        if (typeof parsed === 'string') {
          warn(`$.navigation[${index}] ${parsed}; ignored`)
          return
        }
        if (names.has(parsed.name) || screenPaths.has(pathKey(parsed.path))) {
          warn(`$.navigation[${index}] repeats a name or a screen's path; ignored`)
          return
        }
        names.add(parsed.name)
        navigation.push(parsed)
      })
    }
  }
  return {
    ...(pruned.length > 0 ? { screens: pruned } : {}),
    ...(navigation.length > 0 ? { navigation } : {}),
  }
}

/**
 * The validated screens `parseManifest` kept (none for a manifest without them).
 *
 * @example
 * screensOf(manifest).map((s) => s.id) // ['inspector', 'dashboards.sales']
 */
export function screensOf(manifest: ResourceManifest): readonly UiScreen[] {
  return (manifest as UiManifest).screens ?? []
}

/** The validated navigation links `parseManifest` kept. */
export function navigationOf(manifest: ResourceManifest): readonly NavigationLink[] {
  return (manifest as UiManifest).navigation ?? []
}

/**
 * The screen at an in-app path (exact match, a trailing slash ignored), or `undefined`.
 *
 * @example
 * screenAt(manifest, '/inspector')?.type // 'table-timeline'
 */
export function screenAt(manifest: ResourceManifest, pathname: string): UiScreen | undefined {
  const key = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
  return screensOf(manifest).find((s) => s.path === key)
}
