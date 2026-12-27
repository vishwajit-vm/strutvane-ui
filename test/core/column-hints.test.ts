// Column layout hints (`data-sv-type`, `data-sv-align`): the behaviour decides which field types
// are numeric, so every design right-aligns the same columns (Strata review, 22 Dec, item 2).
import { describe, expect, test } from 'vitest'
import { columnAlign, columnHints, NUMERIC_FIELD_TYPES } from '../../src/core/column-hints.ts'

describe('column hints', () => {
  test.each(['integer', 'bigInteger', 'float', 'decimal', 'money'])(
    '%s is numeric: end',
    (type) => {
      expect(NUMERIC_FIELD_TYPES.has(type)).toBe(true)
      expect(columnAlign(type)).toBe('end')
      expect(columnHints(type)).toEqual({ 'data-sv-type': type, 'data-sv-align': 'end' })
    },
  )

  test.each(['string', 'text', 'enum', 'date', 'datetime', 'boolean', 'belongsTo', 'id', 'json'])(
    '%s keeps the design default (no align attribute at all)',
    (type) => {
      expect(columnAlign(type)).toBeUndefined()
      expect(columnHints(type)).toEqual({ 'data-sv-type': type })
      expect('data-sv-align' in columnHints(type)).toBe(false)
    },
  )
})
