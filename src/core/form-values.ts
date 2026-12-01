/**
 * Form values ↔ API values: the ONE place that decides what a create / edit form sends.
 *
 * Widgets hold whatever their native control produces (a `<select>` always yields text, a number box
 * keeps the person's draft, a custom widget may yield anything). The API validates strictly against
 * each column's cast (framework `schemaFromMetadata`: `z.number().int()` for integers and foreign
 * keys, `z.boolean()`, `z.iso.date()`, `z.iso.datetime()` (UTC `Z` only), decimals as a number or
 * a decimal string, enums as one of their strings) and refuses `null` on a NOT NULL column. So the
 * form never sends widget values directly: every value goes through {@link toApiValue}, and the
 * payload is assembled by {@link buildPayload}, for every field kind, in one place, instead of each
 * widget guessing (acceptance 2026-12-01 F-03: a relation select sent `"12"` → 422; F-04: empty
 * optional inputs sent `null` for NOT NULL columns with a default → 422).
 *
 * Rules:
 * - **Coercion** ({@link toApiValue}) follows the field's type and its JSON Schema `type` (the
 *   framework emits `{type: "integer"}` for every integer cast, foreign keys included). A value
 *   that can't be coerced is passed through unchanged, so validation (client or server) names the
 *   problem instead of the form silently dropping or rewriting input.
 * - **Create** ({@link buildPayload}): an empty value is omitted, so the column's default applies
 *   (the API accepts omission for every non-required column). The one exception: a nullable field
 *   the person cleared after it was prefilled with a default is sent as `null` (they asked for "no
 *   value", not the default).
 * - **Edit**: only changed fields are sent (the API's `PATCH` is partial). A cleared nullable field
 *   is sent as `null`; clearing a NOT NULL field is caught by client validation first
 *   ({@link effectiveRequired}), because `null` can never be stored there.
 * - **Defaults** ({@link fieldDefault}): read from the field schema's standard JSON Schema
 *   `default` keyword, when the manifest carries one, and used to prefill the create form (F-08).
 *
 * @module
 */
import type { FieldDescriptor } from '@strutvane/framework/contracts'
import {
  COLLECTION_RELATION_TYPES,
  INTEGER_TYPES,
  InvalidJsonText,
  isIsoDate,
  itemFieldDescriptor,
  itemProperties,
  NUMERIC_TYPES,
} from './validation.ts'

/** Field types whose value is exact decimal text or a number (the API accepts both). */
const DECIMAL_TYPES: ReadonlySet<string> = new Set(['decimal', 'money'])

/** Field types sent as an ISO-8601 instant in UTC. */
const INSTANT_TYPES: ReadonlySet<string> = new Set(['datetime', 'timestamp'])

/** Field types whose value is text (numbers typed into them are sent as text). */
const TEXT_TYPES: ReadonlySet<string> = new Set([
  'string',
  'text',
  'email',
  'url',
  'phone',
  'slug',
  'markdown',
  'richText',
  'color',
  'uuid',
  'ulid',
  'enum',
  'time',
])

const INTEGER_TEXT = /^[-+]?\d+$/
const NUMBER_TEXT = /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i
const HAS_OFFSET = /(Z|[+-]\d{2}:?\d{2})$/i

/** Is the value "no value" for a form (nothing typed or chosen)? Booleans and arrays never are. */
export function isBlank(value: unknown): boolean {
  return value === undefined || value === null || (typeof value === 'string' && value.trim() === '')
}

/** Does the field hold whole numbers (an integer column, or any field whose schema says so)? */
export function isIntegerField(field: FieldDescriptor): boolean {
  return INTEGER_TYPES.has(field.type) || field.schema?.['type'] === 'integer'
}

const pad = (n: number, width = 2) => String(n).padStart(width, '0')

function toInteger(value: unknown): unknown {
  if (typeof value === 'string') {
    const text = value.trim()
    if (!INTEGER_TEXT.test(text)) return value
    const n = Number(text)
    // Beyond 2^53 a number would silently change the id/amount: keep the text, the API says why.
    return Number.isSafeInteger(n) ? n : value
  }
  return value
}

function toNumber(value: unknown): unknown {
  if (typeof value !== 'string') return value
  const text = value.trim()
  if (!NUMBER_TEXT.test(text)) return value
  const n = Number(text)
  return Number.isFinite(n) ? n : value
}

function toBoolean(value: unknown): unknown {
  if (value === 'true' || value === '1' || value === 1 || value === 'on') return true
  if (value === 'false' || value === '0' || value === 0 || value === 'off') return false
  return value
}

function toDate(value: unknown): unknown {
  if (value instanceof Date && !Number.isNaN(value.getTime()))
    // A person picked a calendar day: their local day, not the UTC one.
    return `${pad(value.getFullYear(), 4)}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`
  if (typeof value === 'string') {
    const day = value.trim().slice(0, 10)
    if (isIsoDate(day) && (value.trim().length === 10 || value.trim()[10] === 'T')) return day
  }
  return value
}

function toInstant(value: unknown): unknown {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? value : value.toISOString()
  if (typeof value !== 'string') return value
  const text = value.trim()
  // Only things that look like a date: `new Date('12')` would happily invent one.
  if (!/^\d{4}-\d{2}-\d{2}/.test(text)) return value
  // Text with no offset (a `datetime-local` value) is the viewer's wall clock, like the widget.
  const d = new Date(text)
  if (Number.isNaN(d.getTime())) return value
  // The API accepts UTC `Z` instants only (`z.iso.datetime()`): normalise every offset.
  return HAS_OFFSET.test(text) || text.length > 10 ? d.toISOString() : value
}

function toJson(value: unknown): unknown {
  if (value instanceof InvalidJsonText || typeof value !== 'string') return value
  const text = value.trim()
  // Only object/array text is parsed: a JSON field may legitimately hold a plain string.
  if (!text.startsWith('{') && !text.startsWith('[')) return value
  try {
    return JSON.parse(text) as unknown
  } catch {
    return new InvalidJsonText(value)
  }
}

/** The related id in a relation value (a plain id, or an embedded record from `include`). */
function relationValue(value: unknown): unknown {
  if (typeof value === 'object' && value !== null && !Array.isArray(value) && 'id' in value)
    return (value as { readonly id: unknown }).id
  return value
}

/**
 * The value the API expects for one field, from whatever the form holds.
 *
 * Blank text becomes `null` (whether `null` is then sent is {@link buildPayload}'s decision).
 * Values that can't be coerced are returned unchanged, so validation reports them.
 *
 * @example
 * toApiValue({ name: 'customer_id', type: 'belongsTo', schema: { type: 'integer' }, ... }, '12') // 12
 * toApiValue({ name: 'is_active', type: 'boolean', ... }, 'true') // true
 * toApiValue({ name: 'shipped_at', type: 'datetime', ... }, '2026-12-01T10:30') // '2026-12-01T09:30:00.000Z' in UTC+1
 */
export function toApiValue(field: FieldDescriptor, value: unknown): unknown {
  if (value instanceof InvalidJsonText) return value
  if (isBlank(value)) return null
  const type = field.type
  if (type === 'belongsTo' || field.relation?.kind === 'belongsTo') {
    const id = relationValue(value)
    return isIntegerField(field) ? toInteger(id) : id
  }
  if (type === 'array') return arrayValue(field, value)
  if (type === 'json') return toJson(value)
  if (type === 'boolean' || field.schema?.['type'] === 'boolean') return toBoolean(value)
  if (isIntegerField(field)) return toInteger(value)
  // A schema that says `number` wins over the type (array items are typed `decimal` but numbers).
  if (field.schema?.['type'] === 'number') return toNumber(value)
  // Decimals: exact text stays text (the API accepts decimal text or a number).
  if (DECIMAL_TYPES.has(type)) return typeof value === 'string' ? value.trim() : value
  if (NUMERIC_TYPES.has(type)) return toNumber(value)
  if (type === 'date') return toDate(value)
  if (INSTANT_TYPES.has(type)) return toInstant(value)
  if (TEXT_TYPES.has(type) && (typeof value === 'number' || typeof value === 'boolean'))
    return String(value)
  return value
}

/** Array fields with object items: coerce each item property like a field of its own. */
function arrayValue(field: FieldDescriptor, value: unknown): unknown {
  if (!Array.isArray(value)) return value
  const properties = Object.entries(itemProperties(field))
  if (properties.length === 0) return value
  return value.map((item: unknown) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) return item
    const row: Record<string, unknown> = { ...(item as Record<string, unknown>) }
    for (const [prop, schema] of properties) {
      if (prop in row) row[prop] = toApiValue(itemFieldDescriptor(field, prop, schema), row[prop])
    }
    return row
  })
}

/**
 * The field's default value from the manifest (JSON Schema `default` in `field.schema`), coerced
 * to the field's type, or `undefined` when there is none or it does not fit the field (an enum
 * default that is not one of its values, a SQL expression such as `CURRENT_TIMESTAMP`, …).
 *
 * @example
 * fieldDefault({ name: 'is_active', type: 'boolean', schema: { type: 'boolean', default: true }, ... }) // true
 */
export function fieldDefault(field: FieldDescriptor): unknown {
  const schema = field.schema
  if (schema === undefined || !Object.hasOwn(schema, 'default')) return undefined
  const raw: unknown = schema['default']
  if (raw === null) return field.nullable ? null : undefined
  const value = toApiValue(field, raw)
  return fitsField(field, value) ? value : undefined
}

/** Does a (coerced) value have the shape the field's type needs? Used to vet manifest defaults. */
function fitsField(field: FieldDescriptor, value: unknown): boolean {
  const type = field.type
  if (field.enumValues !== undefined && field.enumValues.length > 0)
    return typeof value === 'string' && field.enumValues.includes(value)
  if (type === 'boolean') return typeof value === 'boolean'
  if (type === 'belongsTo') return typeof value === 'number' || typeof value === 'string'
  if (isIntegerField(field)) return typeof value === 'number' && Number.isInteger(value)
  if (DECIMAL_TYPES.has(type))
    return (
      (typeof value === 'number' && Number.isFinite(value)) ||
      (typeof value === 'string' && NUMBER_TEXT.test(value))
    )
  if (NUMERIC_TYPES.has(type)) return typeof value === 'number' && Number.isFinite(value)
  if (type === 'date') return typeof value === 'string' && isIsoDate(value)
  if (INSTANT_TYPES.has(type)) return typeof value === 'string' && HAS_OFFSET.test(value)
  if (type === 'json') return !(value instanceof InvalidJsonText)
  if (type === 'array') return Array.isArray(value)
  return typeof value === 'string'
}

/**
 * The value a form field starts with: the record's value (edit), else the manifest default
 * (create), else an empty value (`false` for booleans, `[]` for arrays, `null` otherwise).
 *
 * @example
 * initialFieldValue(isActive, undefined) // true when the manifest says `default: true`
 */
export function initialFieldValue(field: FieldDescriptor, record: unknown): unknown {
  if (typeof record === 'object' && record !== null) {
    const value = (record as Readonly<Record<string, unknown>>)[field.name]
    if (value !== undefined) return value
  }
  const fallback = fieldDefault(field)
  return fallback === undefined ? emptyFieldValue(field) : fallback
}

/**
 * The value of an untouched field with no default: `false` for booleans (a checkbox is never
 * "empty"), `[]` for arrays, `null` otherwise.
 *
 * @example
 * emptyFieldValue({ name: 'paid', type: 'boolean', ... }) // false
 */
export function emptyFieldValue(field: FieldDescriptor): unknown {
  if (field.type === 'array') return []
  if (field.type === 'boolean') return false
  return null
}

/**
 * Is the field required in this mode? On create, as the manifest says. On edit, also every NOT
 * NULL scalar: clearing it could only be refused by the API (`null` can't be stored), so the form
 * says "required" before sending. Booleans and arrays are never blank, so they are left alone.
 *
 * @example
 * effectiveRequired(stock, 'edit') // true: `stock` is NOT NULL
 */
export function effectiveRequired(field: FieldDescriptor, mode: 'create' | 'edit'): boolean {
  if (field.required) return true
  if (mode === 'create' || field.nullable) return false
  return field.type !== 'boolean' && field.type !== 'array' && !field.readOnly
}

/** Same JSON value? (Decides which fields an edit changed, after coercion.) */
function sameValue(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
}

/** One field of a form, for {@link buildPayload}. */
export interface PayloadField {
  readonly field: FieldDescriptor
  /** Read-only fields are never sent. */
  readonly readOnly: boolean
}

/**
 * The request body for a create (`POST`) or edit (`PATCH`), from the form's current values and the
 * values it started with. See the module comment for the rules.
 *
 * @example
 * buildPayload(fields, { customer_id: '12', stock: null }, { customer_id: null, stock: null }, 'create')
 * // { customer_id: 12 }  (stock omitted: the column default applies)
 */
export function buildPayload(
  fields: readonly PayloadField[],
  values: Readonly<Record<string, unknown>>,
  initial: Readonly<Record<string, unknown>>,
  mode: 'create' | 'edit',
): Record<string, unknown> {
  const payload: Record<string, unknown> = {}
  for (const { field, readOnly } of fields) {
    if (readOnly || field.type === 'id' || COLLECTION_RELATION_TYPES.has(field.type)) continue
    const value = toApiValue(field, values[field.name])
    const start = toApiValue(field, initial[field.name])
    if (mode === 'edit') {
      if (sameValue(value, start)) continue
      payload[field.name] = value
      continue
    }
    if (value !== null) {
      payload[field.name] = value
      continue
    }
    // Empty on create: omit (the column default applies), unless the person cleared a prefilled
    // default of a nullable field, which means "no value".
    if (field.nullable && start !== null) payload[field.name] = null
  }
  return payload
}
