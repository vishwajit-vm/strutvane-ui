/**
 * Layout hints the behaviour puts on list columns, so a design can style a column by what it
 * holds without knowing the resource: `data-sv-type` (the field type) on every `th` and `td`, and
 * `data-sv-align="end"` on numeric ones.
 *
 * Why the behaviour decides "numeric" and not each design: the set of field types belongs to the
 * manifest, and every design must agree on it, or one design would right-align `money` and another
 * leave it ragged. Numbers line up only when right-aligned with tabular figures, the convention
 * of every spreadsheet and ledger.
 *
 * "Numeric" is the one set the rest of the behaviour already uses ({@link NUMERIC_TYPES}: client
 * validation, the filter builder, form values), so a new numeric field type is added in one place.
 *
 * @module
 */

import { NUMERIC_TYPES } from './validation.ts'

/** Where a column's content sits: `end` for numbers, `undefined` (the design's default) otherwise. */
export type ColumnAlign = 'end' | undefined

/**
 * The alignment hint of a column of this field type.
 *
 * @example
 * columnAlign('money')  // 'end'
 * columnAlign('string') // undefined
 */
export function columnAlign(type: string): ColumnAlign {
  return NUMERIC_TYPES.has(type) ? 'end' : undefined
}

/**
 * The `data-sv-*` attributes of one list header or cell for a field type. Spread on the `th` and
 * every `td` of the column.
 *
 * @example
 * <td {...columnHints(field.type)}>…</td> // data-sv-type="decimal" data-sv-align="end"
 */
export function columnHints(type: string): {
  readonly 'data-sv-type': string
  readonly 'data-sv-align'?: 'end'
} {
  const align = columnAlign(type)
  return align === undefined
    ? { 'data-sv-type': type }
    : { 'data-sv-type': type, 'data-sv-align': align }
}
