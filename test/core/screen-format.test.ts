// RFC-0016 §3.5 "Rendering rules": every format becomes text; json is a bounded tree.
import { describe, expect, test } from 'vitest'
import {
  badgeTone,
  EMPTY_VALUE,
  formatScreenValue,
  formatWidgetValue,
  jsonTree,
  jsonTreeTruncated,
  plainText,
  safeJson,
  toDate,
  truncateText,
  visibleControls,
} from '../../src/core/screen-format.ts'

describe('formatScreenValue', () => {
  test('missing and null are an em dash, whatever the format', () => {
    for (const format of ['text', 'code', 'number', 'datetime', 'badge', 'id', 'json'] as const) {
      expect(formatScreenValue(null, format, 'en').text).toBe(EMPTY_VALUE)
      expect(formatScreenValue(undefined, format, 'en').text).toBe(EMPTY_VALUE)
    }
  })

  test('numbers and durations in the locale', () => {
    expect(formatScreenValue(1234.5, 'number', 'en').text).toBe('1,234.5')
    expect(formatScreenValue(1234.5, 'number', 'de').text).toBe('1.234,5')
    expect(formatScreenValue('12', 'duration-ms', 'en').text).toBe('12 ms')
    expect(formatScreenValue('abc', 'number', 'en').text).toBe('abc')
    expect(formatScreenValue({}, 'number', 'en').text).toBe(EMPTY_VALUE)
  })

  test('datetimes: local text, UTC instant as the title', () => {
    const value = formatScreenValue(Date.parse('2026-12-13T10:00:00Z'), 'datetime', 'en')
    expect(value.title).toBe('2026-12-13T10:00:00.000Z')
    expect(value.text).toMatch(/2026/)
    expect(formatScreenValue('2026-12-13T10:00:00Z', 'datetime', 'en').title).toBe(
      '2026-12-13T10:00:00.000Z',
    )
    expect(formatScreenValue('yesterday', 'datetime', 'en')).toEqual({ text: 'yesterday' })
  })

  test('code and json: strings as they are, other values as JSON text', () => {
    expect(formatScreenValue('<b>x</b>', 'code', 'en').text).toBe('<b>x</b>')
    expect(formatScreenValue({ a: 1 }, 'json', 'en').text).toBe('{\n  "a": 1\n}')
    expect(formatScreenValue({ a: 1 }, 'text', 'en').text).toBe('{\n  "a": 1\n}')
    expect(formatScreenValue(true, 'text', 'en').text).toBe('true')
  })

  test('helpers', () => {
    expect(plainText(10n)).toBe('10')
    expect(plainText(Number.NaN)).toBeUndefined()
    expect(toDate('not a date')).toBeUndefined()
    expect(toDate('2026-13-45')).toBeUndefined()
    const cyclic: Record<string, unknown> = {}
    cyclic['self'] = cyclic
    expect(safeJson(cyclic)).toBe(EMPTY_VALUE)
    expect(truncateText('abcdef', 4)).toBe('abc…')
    expect(truncateText('abc', 4)).toBe('abc')
  })
})

describe('badgeTone', () => {
  test.each([
    ['200', 'neutral'],
    ['ok', 'neutral'],
    ['404', 'warning'],
    ['slow', 'warning'],
    [500, 'danger'],
    ['FAILED', 'danger'],
    [null, 'neutral'],
    ['query', 'neutral'],
  ])('%j → %s', (value, tone) => {
    expect(badgeTone(value)).toBe(tone)
  })
})

describe('jsonTree', () => {
  test('own keys only, values as text', () => {
    const value = Object.assign(Object.create({ inherited: 1 }) as object, { a: 'x', b: [1, null] })
    expect(jsonTree(value)).toEqual({
      kind: 'object',
      key: '',
      array: false,
      size: 2,
      hidden: 0,
      children: [
        { kind: 'value', key: 'a', text: 'x' },
        {
          kind: 'object',
          key: 'b',
          array: true,
          size: 2,
          hidden: 0,
          children: [
            { kind: 'value', key: '0', text: '1' },
            { kind: 'value', key: '1', text: 'null' },
          ],
        },
      ],
    })
  })

  test('bounded by depth and keys; the rest is counted for "show more"', () => {
    let deep: unknown = 'bottom'
    for (let i = 0; i < 10; i++) deep = { next: deep }
    const tree = jsonTree(deep)
    expect(jsonTreeTruncated(tree)).toBe(true)
    const wide = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`k${i}`, i]))
    const bounded = jsonTree(wide)
    expect(bounded.kind === 'object' && bounded.children.length).toBe(200)
    expect(bounded.kind === 'object' && bounded.hidden).toBe(100)
    expect(jsonTreeTruncated(jsonTree({ a: 1 }))).toBe(false)
    expect(jsonTree('x')).toEqual({ kind: 'value', key: '', text: 'x' })
  })
})

describe('formatWidgetValue', () => {
  test('number, currency, percent, null', () => {
    expect(formatWidgetValue(1234.567, 'number', 'en')).toBe('1,234.57')
    expect(formatWidgetValue(1234.5, 'currency', 'en')).toBe('1,234.50')
    expect(formatWidgetValue(0.25, 'percent', 'en')).toBe('25%')
    expect(formatWidgetValue(null, 'number', 'en')).toBe(EMPTY_VALUE)
    expect(formatWidgetValue(Number.NaN, 'number', 'en')).toBe(EMPTY_VALUE)
  })
})

describe('visibleControls (recorded data is attacker-controlled)', () => {
  test('bidi, zero-width, C0 and C1 controls become visible; layout is kept where asked', () => {
    expect(visibleControls('a\u202Eb\u200Bc')).toBe('a<U+202E>b<U+200B>c')
    expect(visibleControls('\u001b[31mred\u007f')).toBe('\u241b[31mred\u2421')
    expect(visibleControls('\u0085')).toBe('<U+0085>')
    expect(visibleControls('a\nb\tc')).toBe('a\u240ab\u2409c')
    expect(visibleControls('a\nb\tc', true)).toBe('a\nb\tc')
  })

  test('applied to every text format and json keys and values', () => {
    expect(formatScreenValue('x\u202Ey', 'text', 'en').text).toBe('x<U+202E>y')
    expect(formatScreenValue('x\u001by', 'code', 'en').text).toBe('x\u241by')
    expect(formatScreenValue('i\u2066d', 'id', 'en').text).toBe('i<U+2066>d')
    const tree = jsonTree({ 'k\u202E': 'v\u200B' })
    expect(tree.kind === 'object' && tree.children[0]).toEqual({
      kind: 'value',
      key: 'k<U+202E>',
      text: 'v<U+200B>',
    })
  })

  test('truncateText looks at the head of a huge value only', () => {
    const huge = 'y'.repeat(3_000_000)
    expect(truncateText(huge, 10)).toBe('yyyyyyyyy…')
  })
})
