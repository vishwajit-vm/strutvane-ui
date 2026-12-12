/**
 * How screen values become text (hub RFC-0016 §3.5 "Rendering rules", §3.6 widget formats).
 *
 * Every format is drawn as text, never as HTML: these functions return strings (or a tree of
 * strings for `json`), and the components put them into React text nodes. Missing and `null`
 * values become an em dash. Numbers and dates use the UI's locale and the viewer's time zone.
 *
 * @module
 */
import type { ScreenValueFormat } from './screens.ts'

/** What a missing or `null` value shows. */
export const EMPTY_VALUE = '—'

/** Longest text a table cell shows before cutting it (the detail panel shows it whole). */
export const CELL_TEXT_LIMIT = 160

/** A value as display text: strings as they are, numbers and booleans as text, else `undefined`. */
export function plainText(value: unknown): string | undefined {
  if (typeof value === 'string') return value
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : undefined
  if (typeof value === 'boolean') return String(value)
  if (typeof value === 'bigint') return String(value)
  return undefined
}

/**
 * A time value as a `Date`: epoch milliseconds or an ISO 8601 string. `undefined` for anything
 * else or an invalid date.
 *
 * @example
 * toDate(1765500000000)?.toISOString() // '2025-12-12T00:40:00.000Z'
 */
export function toDate(value: unknown): Date | undefined {
  let date: Date | undefined
  if (typeof value === 'number' && Number.isFinite(value)) date = new Date(value)
  else if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) date = new Date(value)
  return date !== undefined && !Number.isNaN(date.getTime()) ? date : undefined
}

/** A formatted value: the text shown and, for datetimes, the UTC value for the title attribute. */
export interface FormattedValue {
  readonly text: string
  /** The exact value, shown as a tooltip (`title`): the UTC instant of a datetime. */
  readonly title?: string
}

/**
 * Format one value for a table cell or a detail field. `json` and `code` values that are not
 * text are shown as JSON text here (components draw `json` as a tree in the detail panel).
 *
 * @example
 * formatScreenValue(1234.5, 'number', 'en').text // '1,234.5'
 * formatScreenValue(12, 'duration-ms', 'en').text // '12 ms'
 * formatScreenValue(null, 'text', 'en').text // '—'
 */
export function formatScreenValue(
  value: unknown,
  format: ScreenValueFormat,
  locale: string,
): FormattedValue {
  if (value === undefined || value === null) return { text: EMPTY_VALUE }
  switch (format) {
    case 'number':
    case 'duration-ms': {
      const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN
      if (!Number.isFinite(n)) return { text: visibleControls(plainText(value) ?? EMPTY_VALUE) }
      const formatted = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format(n)
      return { text: format === 'duration-ms' ? `${formatted} ms` : formatted }
    }
    case 'datetime': {
      const date = toDate(value)
      if (date === undefined) return { text: visibleControls(plainText(value) ?? EMPTY_VALUE) }
      return {
        text: new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'medium' }).format(
          date,
        ),
        title: date.toISOString(),
      }
    }
    case 'json':
    case 'code':
      if (typeof value === 'string') return { text: visibleControls(value, true) }
      return { text: visibleControls(safeJson(value), true) }
    case 'text':
      return { text: visibleControls(plainText(value) ?? safeJson(value), true) }
    default:
      return { text: visibleControls(plainText(value) ?? safeJson(value)) }
  }
}

/** JSON text of a value, or an em dash when it can't be serialised (cycles, bigint). */
export function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) ?? EMPTY_VALUE
  } catch {
    return EMPTY_VALUE
  }
}

/**
 * Cut text for a table cell (whole code points, `…` when cut); the detail shows the full value.
 *
 * @example
 * truncateText('a'.repeat(200), 10) // 'aaaaaaaaa…'
 */
export function truncateText(text: string, limit: number = CELL_TEXT_LIMIT): string {
  // Look at the head only: a multi-megabyte value costs nothing to cut.
  const head = text.length > limit * 2 ? text.slice(0, limit * 2) : text
  const characters = [...head]
  if (head === text && characters.length <= limit) return text
  return `${characters.slice(0, limit - 1).join('')}…`
}

const CONTROL_OR_FORMAT = /[\p{Cc}\p{Cf}]/gu

/**
 * Make control and invisible format characters visible (recorded data is attacker-controlled):
 * C0 controls become their Control Pictures (`ESC` → `␛`), DEL `␡`, everything else of `Cc`/`Cf`
 * (bidi overrides and isolates, zero-width characters, C1 controls) `<U+202E>`. With
 * `keepLayout`, line feeds and tabs stay (SQL and stack traces keep their lines). So data can't
 * reorder or hide the text around it on screen, and Copy never puts a terminal escape on the
 * clipboard.
 *
 * @example
 * visibleControls('a\u202Eb') // 'a<U+202E>b'
 * visibleControls('\u001b[31m') // '␛[31m'
 */
export function visibleControls(text: string, keepLayout: boolean = false): string {
  return text.replace(CONTROL_OR_FORMAT, (c) => {
    if (keepLayout && (c === '\n' || c === '\t')) return c
    const code = c.codePointAt(0) ?? 0
    if (code < 0x20) return String.fromCodePoint(0x2400 + code)
    if (code === 0x7f) return '\u2421'
    return `<U+${code.toString(16).toUpperCase().padStart(4, '0')}>`
  })
}

/** The tone a `badge` value gets (a subset of the design's tones). */
export type BadgeTone = 'neutral' | 'warning' | 'danger'

/**
 * The tone of a `badge` value, from its class (RFC-0016 §3.5): `2xx`/`ok` neutral, `4xx`/`slow`
 * warning, `5xx`/`failed` danger. Anything else is neutral. The text always says the value too,
 * so colour is never the only signal.
 *
 * @example
 * badgeTone('503') // 'danger'
 * badgeTone('slow') // 'warning'
 */
export function badgeTone(value: unknown): BadgeTone {
  const text = plainText(value)?.trim().toLowerCase() ?? ''
  if (/^5\d\d$/.test(text) || ['failed', 'error', 'exception', 'fatal'].includes(text))
    return 'danger'
  if (/^4\d\d$/.test(text) || ['slow', 'warning', 'retrying'].includes(text)) return 'warning'
  return 'neutral'
}

/** One node of a `json` value drawn as a tree of text. */
export type JsonNode =
  | { readonly kind: 'value'; readonly key: string; readonly text: string }
  | {
      readonly kind: 'object'
      readonly key: string
      readonly array: boolean
      readonly size: number
      readonly children: readonly JsonNode[]
      /** Entries left out by the key budget or the depth limit. */
      readonly hidden: number
    }

/** The default limits of a json tree: 6 levels, 200 keys (RFC-0016 §3.5). */
export const JSON_LIMITS: { readonly depth: number; readonly keys: number } = Object.freeze({
  depth: 6,
  keys: 200,
})

/**
 * A json value as a bounded tree of text nodes: at most `limits.depth` levels and `limits.keys`
 * entries in total (the rest is counted as `hidden`, for a "show more"). Keys are read with
 * `Object.keys` (own, enumerable), so nothing from the prototype chain appears.
 *
 * @example
 * jsonTree({ sql: 'select 1' }).children[0] // { kind: 'value', key: 'sql', text: 'select 1' }
 */
export function jsonTree(
  value: unknown,
  limits: { readonly depth: number; readonly keys: number } = JSON_LIMITS,
): JsonNode {
  let budget = limits.keys
  const walk = (key: string, v: unknown, depth: number): JsonNode => {
    if (typeof v !== 'object' || v === null)
      return {
        kind: 'value',
        key: visibleControls(key),
        text: v === null ? 'null' : visibleControls(plainText(v) ?? EMPTY_VALUE, true),
      }
    const array = Array.isArray(v)
    const entries: [string, unknown][] = array
      ? (v as unknown[]).map((item, i) => [String(i), item])
      : Object.keys(v).map((k) => [k, (v as Record<string, unknown>)[k]])
    const shownKey = visibleControls(key)
    if (depth >= limits.depth)
      return {
        kind: 'object',
        key: shownKey,
        array,
        size: entries.length,
        children: [],
        hidden: entries.length,
      }
    const children: JsonNode[] = []
    for (const [k, inner] of entries) {
      if (budget <= 0) break
      budget -= 1
      children.push(walk(k, inner, depth + 1))
    }
    return {
      kind: 'object',
      key: shownKey,
      array,
      size: entries.length,
      children,
      hidden: entries.length - children.length,
    }
  }
  return walk('', value, 0)
}

/** Whether a json tree left anything out (anywhere), so a "show more" is worth offering. */
export function jsonTreeTruncated(node: JsonNode): boolean {
  if (node.kind === 'value') return false
  return node.hidden > 0 || node.children.some(jsonTreeTruncated)
}

/** A widget's value format (RFC-0016 §3.6). */
export type WidgetValueFormat = 'number' | 'currency' | 'percent'

/**
 * Format a widget value. `number`: up to 2 decimals; `currency`: exactly 2 decimals, no symbol
 * (the contract carries no currency code); `percent`: the value as a ratio (`0.25` → `25%`).
 * `null` → em dash.
 *
 * @example
 * formatWidgetValue(1234.5, 'currency', 'en') // '1,234.50'
 * formatWidgetValue(0.25, 'percent', 'en') // '25%'
 */
export function formatWidgetValue(
  value: number | null,
  format: WidgetValueFormat,
  locale: string,
): string {
  if (value === null || !Number.isFinite(value)) return EMPTY_VALUE
  if (format === 'percent')
    return new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 }).format(
      value,
    )
  if (format === 'currency')
    return new Intl.NumberFormat(locale, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value)
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value)
}
