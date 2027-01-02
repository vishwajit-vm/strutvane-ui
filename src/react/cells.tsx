/**
 * Default table cells, keyed by field type (`default` is the required fallback). Cells are pure
 * presentational components; per-column overrides are registered as `Resource.field`. Numbers and
 * dates are formatted with `Intl` for the provider's locale.
 *
 * @module
 */
import type { ReactElement } from 'react'
import { isIsoDate } from '../core/validation.ts'
import { useStrutvane } from './context.ts'
import { useSkins } from './design-hooks.ts'
import { relationId, useRelationTitle } from './relations.ts'
import type { Cell } from './types.ts'

const isEmpty = (v: unknown) => v === null || v === undefined || v === ''

/** Plain text. Objects are never dumped raw: they show their `id` or the empty marker. */
export const DefaultCell: Cell = ({ value }) => {
  const { t } = useStrutvane()
  if (isEmpty(value)) return <>{t('ui.cell.empty')}</>
  if (typeof value === 'object') return <>{relationId(value) ?? t('ui.cell.empty')}</>
  return <>{String(value)}</>
}

/** Yes / No from the catalog. */
export const BooleanCell: Cell = ({ value }) => {
  const { t } = useStrutvane()
  return (
    <>
      {value === true ? t('ui.cell.yes') : value === false ? t('ui.cell.no') : t('ui.cell.empty')}
    </>
  )
}

/** A decimal or integer as a string (`"1250.50"`, `"-3"`): how exact numbers travel over JSON. */
const NUMERIC_STRING = /^-?\d+(\.\d+)?$/

/**
 * Format a number for display. Numeric strings (decimals and big integers, exchanged as text to
 * keep their precision) are formatted from the string itself, so no digit is lost on the way.
 */
function formatNumber(
  value: number | string,
  locale: string,
  options: Intl.NumberFormatOptions,
): string {
  try {
    const format = new Intl.NumberFormat(locale, options).format as (v: number | string) => string
    return format(value)
  } catch {
    return String(value)
  }
}

/** A number, or a numeric string, ready for {@link formatNumber}; `undefined` otherwise. */
function numericValue(value: unknown): number | string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && NUMERIC_STRING.test(value)) return value
  return undefined
}

/** Integers and floats (numbers or numeric strings), locale-formatted. */
export const NumberCell: Cell = ({ value }) => {
  const { t, locale } = useStrutvane()
  const n = numericValue(value)
  return <>{n !== undefined ? formatNumber(n, locale, {}) : t('ui.cell.empty')}</>
}

/** Fraction digits a numeric value carries (`"1.2345"` → 4, `0.125` → 3, `12` → 0). */
function fractionDigits(n: number | string): number {
  const text = typeof n === 'string' ? n : String(n)
  if (/e/i.test(text)) return 20 // exponent form: let Intl show what it can
  return text.split('.')[1]?.length ?? 0
}

/**
 * Decimals and money: at least two fraction digits, and never FEWER than the value has. A
 * `decimal(12,4)` value such as `"1.2345"` must not be shown as `1.23`: that hides the stored
 * value and makes two different values look identical.
 */
export const DecimalCell: Cell = ({ value }) => {
  const { t, locale } = useStrutvane()
  const n = numericValue(value)
  if (n === undefined) return <>{t('ui.cell.empty')}</>
  const digits = Math.min(20, Math.max(2, fractionDigits(n)))
  return <>{formatNumber(n, locale, { minimumFractionDigits: 2, maximumFractionDigits: digits })}</>
}

/** Dates (`YYYY-MM-DD`), shown in the locale's short format. Unparseable values are shown as-is. */
export const DateCell: Cell = ({ value }) => {
  const { t, locale } = useStrutvane()
  if (typeof value !== 'string' || value === '') return <>{t('ui.cell.empty')}</>
  if (!isIsoDate(value)) return <>{value}</>
  let text = value
  try {
    // A calendar date has no time zone: format it in UTC so it never shifts by a day.
    text = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(
      new Date(`${value}T00:00:00Z`),
    )
  } catch {
    // keep the ISO text
  }
  return <time dateTime={value}>{text}</time>
}

/**
 * Datetimes (an instant, ISO-8601 with an offset): shown in the VIEWER's time zone and locale, with
 * the exact instant kept in `<time dateTime>`. Unparseable values are shown as-is.
 */
export const DateTimeCell: Cell = ({ value }) => {
  const { t, locale } = useStrutvane()
  if (typeof value !== 'string' || value === '') return <>{t('ui.cell.empty')}</>
  const instant = new Date(value)
  if (Number.isNaN(instant.getTime())) return <>{value}</>
  let text = value
  try {
    text = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
      instant,
    )
  } catch {
    // keep the ISO text
  }
  return <time dateTime={value}>{text}</time>
}

/**
 * belongsTo: the related record's title (batched lookup). The id is never shown as if it were the
 * title (issue #60): while loading the cell says so, and a record that didn't load, or that the
 * server didn't return, is "#id" plus what happened, from the message catalog. Each state carries
 * `data-sv-state` for designs.
 */
export const RelationCell: Cell = ({ field, value }) => {
  const { t } = useStrutvane()
  const title = useRelationTitle(field, value)
  switch (title.status) {
    case 'none':
      return <>{t('ui.cell.empty')}</>
    case 'ready':
      return <>{title.label}</>
    case 'loading':
      return (
        <span data-sv-part="relation-state" data-sv-state="loading" aria-busy="true">
          {t('ui.cell.relationLoading')}
        </span>
      )
    case 'missing':
      return (
        <span data-sv-part="relation-state" data-sv-state="missing">
          {t('ui.cell.relationMissing', { id: title.id })}
        </span>
      )
    case 'failed':
      return (
        <span data-sv-part="relation-state" data-sv-state="failed">
          {t('ui.cell.relationFailed', { id: title.id })}
        </span>
      )
  }
}

/** JSON values (`type: "json"`): compact JSON text, never hidden behind the empty marker. */
export const JsonCell: Cell = ({ value }) => {
  const { t } = useStrutvane()
  if (value === null || value === undefined) return <>{t('ui.cell.empty')}</>
  return <code>{JSON.stringify(value)}</code>
}

/**
 * Enum values (`type: "enum"`): the design's `Badge` skin with tone `neutral`, so a status column
 * reads as a set of labels and not as free text. The value itself is the text (the badge's colour
 * says nothing on its own); an empty value is the empty marker, never an empty badge. A value that
 * is not a string (a malformed record) is shown as plain text, outside a badge.
 */
export const EnumCell: Cell = ({ value }) => {
  const { t } = useStrutvane()
  const { Badge } = useSkins()
  if (isEmpty(value)) return <>{t('ui.cell.empty')}</>
  // Objects are never dumped raw (as in DefaultCell); other primitives are shown as text.
  if (typeof value === 'object') return <>{t('ui.cell.empty')}</>
  if (typeof value !== 'string') return <>{String(value)}</>
  return <Badge tone="neutral">{value}</Badge>
}

/** Arrays: the number of items. */
export const ArrayCell: Cell = ({ value }) => {
  const { t, locale } = useStrutvane()
  return <>{Array.isArray(value) ? formatNumber(value.length, locale, {}) : t('ui.cell.empty')}</>
}

/** Shown in place of a cell that crashed while rendering (see `RenderBoundary`). */
export const CellFallback = (): ReactElement => {
  const { t } = useStrutvane()
  return <>{t('ui.cell.error')}</>
}

/** Default cell map. */
export const defaultCells: Readonly<Record<string, Cell>> = Object.freeze({
  default: DefaultCell,
  boolean: BooleanCell,
  integer: NumberCell,
  bigInteger: NumberCell,
  float: NumberCell,
  decimal: DecimalCell,
  money: DecimalCell,
  date: DateCell,
  datetime: DateTimeCell,
  timestamp: DateTimeCell,
  belongsTo: RelationCell,
  array: ArrayCell,
  json: JsonCell,
  enum: EnumCell,
})
