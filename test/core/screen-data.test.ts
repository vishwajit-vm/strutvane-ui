// RFC-0016 §3.5: the data rules of a timeline screen. Own-property reads only, the `{rowKey}`
// placeholder never filled with an empty, `.` or `..` value (framework review item L8), only
// declared params sent, links built from validated screen paths only.
import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { parseManifest } from '../../src/core/manifest-client.ts'
import {
  activeTab,
  cleanFilters,
  fieldVisible,
  fillEndpoint,
  filtersForTab,
  linkHref,
  listParams,
  mergeRows,
  presetWindow,
  readDataKey,
  readTimelineQuery,
  rowKeyText,
  timelineSearch,
  uniqueRows,
} from '../../src/core/screen-data.ts'
import { screensOf, type TableTimelineScreen } from '../../src/core/screens.ts'
import { copy, inspectorScreen, manifestWithScreens } from '../fixtures/screens.ts'

const parsed = parseManifest(
  manifestWithScreens({
    screens: [
      {
        ...copy(inspectorScreen),
        timeRange: { fromParam: 'from', toParam: 'to', presets: ['1h', '24h', '7d'] },
      },
    ],
  }),
)
if (!parsed.ok) throw new Error('fixture must parse')
const screens = screensOf(parsed.manifest)
const inspector = screens[0] as TableTimelineScreen

describe('readDataKey', () => {
  test('own properties only, dotted paths', () => {
    expect(readDataKey({ content: { sql: 'select 1' } }, 'content.sql')).toBe('select 1')
    expect(readDataKey({ content: null }, 'content.sql')).toBeUndefined()
    expect(readDataKey({ a: [1] }, 'a.length')).toBeUndefined()
    expect(readDataKey({}, 'toString')).toBeUndefined()
    expect(readDataKey({}, '__proto__')).toBeUndefined()
    expect(readDataKey(Object.create({ inherited: 'x' }), 'inherited')).toBeUndefined()
    expect(readDataKey('text', 'length')).toBeUndefined()
  })
})

describe('L8: the {rowKey} placeholder', () => {
  test.each([
    ['', undefined],
    ['.', undefined],
    ['..', undefined],
    [null, undefined],
    [undefined, undefined],
    [Number.NaN, undefined],
    [Number.POSITIVE_INFINITY, undefined],
    [{}, undefined],
    [true, undefined],
    ['x'.repeat(201), undefined],
    ['\uD800', undefined], // a lone surrogate can't be encoded
    ['0193abc', '/api/entries/0193abc'],
    ['0193-x_y.z~', '/api/entries/0193-x_y.z~'],
    [42, '/api/entries/42'],
    ['...', '/api/entries/...'],
    // Anything but unreserved characters is refused, so no proxy that decodes `%2F`/`%5C` (or
    // decodes twice) can turn a key into a path separator.
    ['a/b', undefined],
    ['a\\b', undefined],
    ['a b?c#d', undefined],
    ["it's (x)*!", undefined],
    ['%2e%2e', undefined],
    ['..%2F..%2Fadmin', undefined],
    ['caf\u00e9', undefined],
  ])('%j → %s', (value, expected) => {
    expect(fillEndpoint('/api/entries/{id}', 'id', value)).toBe(expected)
  })

  test('rowKeyText refuses what fillEndpoint refuses', () => {
    expect(rowKeyText('..')).toBeUndefined()
    expect(rowKeyText(0)).toBe('0')
  })

  test('fuzz: a filled endpoint never leaves its path (WHATWG URL keeps it exactly)', () => {
    fc.assert(
      fc.property(
        fc.oneof(fc.string(), fc.constantFrom('.', '..', '', '%2e', '/..', '\\..')),
        (value) => {
          const filled = fillEndpoint('/api/entries/{id}', 'id', value)
          if (filled === undefined) return
          const url = new URL(filled, 'https://app.example')
          expect(url.origin).toBe('https://app.example')
          expect(url.pathname).toBe(filled)
          expect(url.pathname.startsWith('/api/entries/')).toBe(true)
          expect(url.pathname.split('/')).toHaveLength(4)
        },
      ),
      { numRuns: 2000 },
    )
  })
})

describe('filter state in the page URL', () => {
  test('only declared filters, declared enum options, text cut to maxLength', () => {
    const q = readTimelineQuery(
      inspector,
      `?type=query&evil=1&status=${'5'.repeat(40)}&request_id=&cursor=x&_range=24h`,
    )
    expect(q).toEqual({ filters: { type: 'query', status: '5'.repeat(32) }, range: '24h' })
    expect(readTimelineQuery(inspector, '?type=job&_range=99y')).toEqual({ filters: {} })
  })

  test('one state, one URL (declared order)', () => {
    expect(timelineSearch(inspector, { filters: { request_id: 'r 1', type: 'query' } })).toBe(
      'type=query&request_id=r+1',
    )
    expect(timelineSearch(inspector, { filters: {}, range: '7d' })).toBe('_range=7d')
    expect(timelineSearch(inspector, { filters: { nope: 'x' }, range: 'bad' })).toBe('')
  })

  test('cleanFilters ignores inherited keys', () => {
    const values = Object.create({ type: 'query' }) as Record<string, string>
    expect(cleanFilters(inspector, values)).toEqual({})
  })
})

describe('tabs', () => {
  test('the active tab is derived from the filters', () => {
    expect(activeTab(inspector, {})).toBe('all')
    expect(activeTab(inspector, { type: 'query', status: '500' })).toBe('queries')
    expect(activeTab(inspector, { type: 'request' })).toBe('requests')
  })

  test('choosing a tab replaces tab-controlled params and keeps the others', () => {
    expect(filtersForTab(inspector, { type: 'query', status: '500' }, 'exceptions')).toEqual({
      type: 'exception',
      status: '500',
    })
    expect(filtersForTab(inspector, { type: 'query' }, 'all')).toEqual({})
    expect(filtersForTab(inspector, { type: 'query' }, 'nope')).toEqual({ type: 'query' })
  })
})

describe('request parameters', () => {
  const now = Date.parse('2026-12-13T12:00:00.000Z')

  test('declared filters, limit within 1…max, cursor as sent, time window', () => {
    expect(
      listParams(
        inspector,
        { filters: { type: 'query' }, range: '24h' },
        { limit: 500, cursor: 'opaque+/=' },
        now,
      ),
    ).toEqual({
      type: 'query',
      from: '2026-12-12T12:00:00.000Z',
      to: '2026-12-13T12:00:00.000Z',
      limit: '100',
      cursor: 'opaque+/=',
    })
    expect(listParams(inspector, { filters: {} }, { limit: 0 }, now)).toEqual({ limit: '1' })
  })

  test('presetWindow', () => {
    expect(presetWindow('1h', now)?.from).toBe('2026-12-13T11:00:00.000Z')
    expect(presetWindow('2w', now)?.from).toBe('2026-11-29T12:00:00.000Z')
    expect(presetWindow('1m', now)?.from).toBe('2026-11-13T12:00:00.000Z')
    expect(presetWindow('1y', now)?.from).toBe('2025-12-13T12:00:00.000Z')
    expect(presetWindow('0d', now)).toBeUndefined()
    expect(presetWindow('7x', now)).toBeUndefined()
  })
})

describe('drill-down links', () => {
  const sameRequest = inspector.links?.[0]
  if (sameRequest === undefined) throw new Error('fixture has links')

  test('a link fills placeholders and builds the target path with declared filters', () => {
    expect(linkHref(sameRequest, { requestId: 'r-1 &x=1' }, screens)).toBe(
      '/inspector?request_id=r-1+%26x%3D1',
    )
  })

  test('hidden when `when` is empty, a placeholder is missing, or the target is gone', () => {
    expect(linkHref(sameRequest, { requestId: null }, screens)).toBeUndefined()
    expect(linkHref(sameRequest, { requestId: '' }, screens)).toBeUndefined()
    expect(linkHref(sameRequest, {}, screens)).toBeUndefined()
    expect(
      linkHref({ ...sameRequest, when: undefined } as never, { requestId: { x: 1 } }, screens),
    ).toBeUndefined()
    expect(linkHref(sameRequest, { requestId: 'r' }, [])).toBeUndefined()
  })

  test('a filled value the target refuses (not an enum option) hides the link', () => {
    const link = {
      label: 'L',
      from: 'row' as const,
      screen: 'inspector',
      filters: { type: '{kind}' },
    }
    expect(linkHref(link, { kind: 'query' }, screens)).toBe('/inspector?type=query')
    expect(linkHref(link, { kind: 'javascript:alert(1)' }, screens)).toBeUndefined()
  })

  test('never a URL from the data: always the target path', () => {
    fc.assert(
      fc.property(fc.string(), (value) => {
        const href = linkHref(sameRequest, { requestId: value }, screens)
        if (href !== undefined) {
          expect(href.startsWith('/inspector?request_id=')).toBe(true)
          expect(new URL(href, 'https://app.example').origin).toBe('https://app.example')
        }
      }),
      { numRuns: 500 },
    )
  })
})

describe('rows', () => {
  test('fieldVisible (showIf)', () => {
    const sql = inspector.detail?.fields[2]
    if (sql === undefined) throw new Error('fixture')
    expect(fieldVisible(sql, { type: 'query' })).toBe(true)
    expect(fieldVisible(sql, { type: 'request' })).toBe(false)
    expect(fieldVisible(sql, {})).toBe(false)
  })

  test('mergeRows puts new rows on top, updates known rows, keeps older ones', () => {
    const shown = [
      { id: 'b', v: 1 },
      { id: 'a', v: 1 },
    ]
    const fresh = [
      { id: 'c', v: 1 },
      { id: 'b', v: 2 },
      { id: 'c', v: 9 },
    ]
    expect(mergeRows(shown, fresh, 'id')).toEqual([
      { id: 'c', v: 1 },
      { id: 'b', v: 2 },
      { id: 'a', v: 1 },
    ])
  })

  test('uniqueRows drops repeats and rows without a usable key', () => {
    expect(uniqueRows([{ id: 'a' }, { id: 'a' }, { id: '..' }, { id: 1 }, {}], 'id')).toEqual([
      { id: 'a' },
      { id: 1 },
    ])
  })
})
