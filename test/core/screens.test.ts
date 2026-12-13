// RFC-0016: the manifest's admin screens and navigation links, as the UI reads them. Endpoints
// end up in request URLs and labels on screen, so everything is validated; a malformed entry is
// dropped with a warning and the manifest itself is never refused (the resources keep working).
import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { parseManifest } from '../../src/core/manifest-client.ts'
import {
  SERVER_FILTERED,
  screenPaletteEntries,
  screenSidebarEntries,
  sidebarEntries,
} from '../../src/core/navigation.ts'
import {
  cleanText,
  isDataKey,
  isSameSitePath,
  MAX_SCREENS,
  navigationOf,
  parseManifestScreens,
  screenAt,
  screensOf,
  type TableTimelineScreen,
  type UiManifest,
} from '../../src/core/screens.ts'
import { manifest } from '../fixtures/manifest.ts'
import { copy, inspectorScreen, manifestWithScreens, salesScreen } from '../fixtures/screens.ts'

const parse = (raw: Record<string, unknown>) => {
  const warnings: string[] = []
  const result = parseManifestScreens(raw, (w) => warnings.push(w))
  return { ...result, warnings }
}
const one = (entry: unknown) => parse({ screensVersion: 1, screens: [entry] })

/** `inspectorScreen` with one member replaced (dotted path; `undefined` deletes it). */
function variant(
  path: string,
  value: unknown,
  base: unknown = inspectorScreen,
): Record<string, unknown> {
  const entry = copy(base)
  const parts = path.split('.')
  let target: Record<string, unknown> = entry
  for (const part of parts.slice(0, -1)) target = target[part] as Record<string, unknown>
  const last = parts.at(-1) ?? ''
  if (value === undefined) delete target[last]
  else target[last] = value
  return entry
}

describe('parseManifestScreens: well-formed entries', () => {
  test('the inspector and dashboards entries are kept exactly (RFC-0016 §4)', () => {
    const { screens, navigation, warnings } = parse(manifestWithScreens())
    expect(warnings).toEqual([])
    expect(screens).toEqual([salesScreen, inspectorScreen])
    expect(navigation).toEqual([
      {
        name: 'billing',
        label: 'Billing',
        path: '/billing',
        icon: 'credit-card',
        group: 'Account',
        order: 50,
      },
    ])
  })

  test('absent members: nothing, silently (a framework before 0.5)', () => {
    expect(parse({})).toEqual({ warnings: [] })
  })

  test('unknown members of a known type are ignored (a newer optional member)', () => {
    const { screens, warnings } = one({ ...copy(inspectorScreen), future: { x: 1 } })
    expect(warnings).toEqual([])
    expect(screens?.[0]).not.toHaveProperty('future')
  })

  test('an unknown screensVersion ignores both members with one warning', () => {
    const { screens, navigation, warnings } = parse(manifestWithScreens({ screensVersion: 2 }))
    expect(screens).toBeUndefined()
    expect(navigation).toBeUndefined()
    expect(warnings).toEqual([
      '$.screensVersion 2 is not supported (expected 1); screens and navigation ignored',
    ])
    expect(parse(manifestWithScreens({ screensVersion: undefined })).warnings[0]).toMatch(
      /screensVersion undefined/,
    )
  })

  test('an unknown type or typeVersion is dropped with a warning; the rest stays', () => {
    const { screens, warnings } = parse({
      screensVersion: 1,
      screens: [
        { ...copy(salesScreen), id: 'x.a', path: '/a', type: 'kanban' },
        { ...copy(salesScreen), id: 'x.b', path: '/b', typeVersion: 2 },
        inspectorScreen,
      ],
    })
    expect(screens?.map((s) => s.id)).toEqual(['inspector'])
    expect(warnings).toHaveLength(2)
    expect(warnings[0]).toMatch(/\$\.screens\[0\] has a screen type this UI doesn't draw/)
    expect(warnings[1]).toMatch(/\$\.screens\[1\] has widget-grid version 2/)
  })

  test('not arrays: ignored with a warning', () => {
    expect(parse({ screensVersion: 1, screens: {}, navigation: 'x' }).warnings).toEqual([
      '$.screens is not an array; ignored',
      '$.navigation is not an array; ignored',
    ])
  })

  test('repeated ids or paths (any case): the second is dropped', () => {
    const { screens, warnings } = parse({
      screensVersion: 1,
      screens: [
        inspectorScreen,
        variant('path', '/other'),
        variant('id', 'inspector.copy'),
        { ...copy(salesScreen), path: '/INSPECTOR' },
      ],
    })
    expect(screens?.map((s) => s.id)).toEqual(['inspector'])
    expect(warnings).toHaveLength(3)
  })

  test(`at most ${MAX_SCREENS} entries are read`, () => {
    const many = Array.from({ length: MAX_SCREENS + 5 }, (_, i) => ({
      ...copy(salesScreen),
      id: `dashboards.d${i}`,
      path: `/dashboards/d${i}`,
    }))
    const { screens, warnings } = parse({ screensVersion: 1, screens: many })
    expect(screens).toHaveLength(MAX_SCREENS)
    expect(warnings[0]).toMatch(/more than 200 entries/)
  })
})

describe('parseManifestScreens: malformed entries are dropped', () => {
  test.each([
    ['not an object', 'x'],
    ['id with a capital', variant('id', 'Inspector')],
    ['id too long', variant('id', `a${'b'.repeat(64)}`)],
    ['id with a slash', variant('id', 'a/b')],
    ['path not rooted', variant('path', 'inspector')],
    ['path protocol-relative', variant('path', '//evil.example')],
    ['path with ..', variant('path', '/a/../b')],
    ['path with a param', variant('path', '/a/:id')],
    ['title missing', variant('title', undefined)],
    ['title only bidi controls', variant('title', '‮⁦')],
    ['title not text', variant('title', { key: 'x' })],
    ['description not text', variant('description', 1)],
    ['nav not an object', variant('nav', 'x')],
    ['nav icon not a name', variant('nav.icon', '<svg onload=alert(1)>')],
    ['nav order not finite', variant('nav.order', 'Infinity')],
    ['list missing', variant('list', undefined)],
    ['list endpoint absolute URL', variant('list.endpoint', 'https://evil.example/x')],
    ['list endpoint protocol-relative', variant('list.endpoint', '//evil.example/x')],
    ['list endpoint backslash', variant('list.endpoint', '/\\evil.example')],
    ['list endpoint encoded dots', variant('list.endpoint', '/api/%2e%2e/x')],
    ['list endpoint query', variant('list.endpoint', '/api/x?y=1')],
    ['list endpoint fragment', variant('list.endpoint', '/api/x#y')],
    ['list endpoint javascript:', variant('list.endpoint', 'javascript:alert(1)')],
    ['list endpoint placeholder', variant('list.endpoint', '/api/{id}')],
    ['list endpoint dot segment', variant('list.endpoint', '/api/./x')],
    ['list endpoint too long', variant('list.endpoint', `/${'a'.repeat(200)}`)],
    ['cursorParam bad', variant('list.cursorParam', 'Cursor')],
    ['limitParam = cursorParam', variant('list.limitParam', 'cursor')],
    ['pageSize max > 100', variant('list.pageSize.max', 101)],
    ['pageSize default > max', variant('list.pageSize.default', 101)],
    ['pageSize default 0', variant('list.pageSize.default', 0)],
    ['order unknown', variant('list.order', 'random')],
    ['rowKey __proto__', variant('rowKey', '__proto__')],
    ['rowKey constructor path', variant('rowKey', 'a.constructor')],
    ['rowKey too deep', variant('rowKey', 'a.b.c.d.e')],
    ['timeField bad', variant('timeField', 'a-b')],
    ['no columns', variant('columns', [])],
    ['column format unknown', variant('columns', [{ key: 'a', label: 'A', format: 'html' }])],
    [
      'column key prototype',
      variant('columns', [{ key: 'prototype', label: 'A', format: 'text' }]),
    ],
    ['filters not a list', variant('filters', {})],
    ['filter kind unknown', variant('filters', [{ kind: 'date', param: 'a', label: 'A' }])],
    [
      'filter param reused',
      variant('filters', [{ kind: 'text', param: 'limit', label: 'A', maxLength: 5 }]),
    ],
    [
      'filter maxLength 0',
      variant('filters', [{ kind: 'text', param: 'a', label: 'A', maxLength: 0 }]),
    ],
    [
      'enum no options',
      variant('filters', [{ kind: 'enum', param: 'a', label: 'A', options: [] }]),
    ],
    [
      'enum duplicate option',
      variant('filters', [
        {
          kind: 'enum',
          param: 'a',
          label: 'A',
          options: [
            { value: 'x', label: 'X' },
            { value: 'x', label: 'Y' },
          ],
        },
      ]),
    ],
    ['tab filter undeclared', variant('tabs', [{ id: 'a', label: 'A', filters: { nope: 'x' } }])],
    [
      'tab filter not an option',
      variant('tabs', [{ id: 'a', label: 'A', filters: { type: 'job' } }]),
    ],
    [
      'tab id repeated',
      variant('tabs', [
        { id: 'a', label: 'A', filters: {} },
        { id: 'a', label: 'B', filters: {} },
      ]),
    ],
    ['detail endpoint other placeholder', variant('detail.endpoint', '/api/entries/{requestId}')],
    ['detail endpoint partial placeholder', variant('detail.endpoint', '/api/entries/x{id}')],
    ['detail no fields', variant('detail.fields', [])],
    [
      'detail showIf key bad',
      variant('detail.fields', [
        { key: 'a', label: 'A', format: 'text', showIf: { key: '__proto__', equals: 'x' } },
      ]),
    ],
    [
      'link from unknown',
      variant('links', [{ from: 'cell', label: 'L', screen: 'inspector', filters: {} }]),
    ],
    [
      'link filter placeholder bad',
      variant('links', [
        { from: 'row', label: 'L', screen: 'inspector', filters: { request_id: '{__proto__}' } },
      ]),
    ],
    [
      'link filter key bad',
      variant('links', [
        { from: 'row', label: 'L', screen: 'inspector', filters: { 'Bad-Key': 'x' } },
      ]),
    ],
    [
      'link screen not an id',
      variant('links', [{ from: 'row', label: 'L', screen: '../x', filters: {} }]),
    ],
    ['refresh below 10 s', variant('refresh.seconds', 5)],
    ['refresh not whole', variant('refresh.seconds', 10.5)],
    [
      'timeRange preset bad',
      variant('timeRange', { fromParam: 'from', toParam: 'to', presets: ['1 day'] }),
    ],
    [
      'timeRange param clash',
      variant('timeRange', { fromParam: 'limit', toParam: 'to', presets: [] }),
    ],
    ['grid endpoint off-site', variant('layout.endpoint', '//evil.example', salesScreen)],
    ['grid refresh below 30 s', variant('refresh.seconds', 10, salesScreen)],
  ])('%s', (_name, entry) => {
    const { screens, warnings } = one(entry)
    expect(screens).toBeUndefined()
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toMatch(/^\$\.screens\[0\] .+; ignored$/)
  })

  test('a link with from: detail on a screen without a detail panel is refused', () => {
    const entry = variant('detail', undefined)
    expect(one(entry).screens).toBeUndefined()
  })

  test('a __proto__ key in tab filters (JSON own property) never pollutes anything', () => {
    const raw = JSON.parse(
      JSON.stringify(inspectorScreen).replace(
        '"filters":{}',
        '"filters":{"__proto__":{"polluted":"yes"}}',
      ),
    ) as unknown
    const { screens } = one(raw)
    expect(screens).toBeUndefined()
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined()
  })
})

describe('labels are plain text', () => {
  test('control and bidi characters are removed, whitespace collapsed, length capped', () => {
    const entry = variant('title', `Inspector‮⁦ x\n\ty${'z'.repeat(100)}`)
    const title = one(entry).screens?.[0]?.title ?? ''
    expect(title.startsWith('Inspector x y')).toBe(true)
    expect([...title]).toHaveLength(80)
    expect(title.endsWith('…')).toBe(true)
    expect(title).not.toMatch(/[‪-‮⁦-⁩\n\t]/)
  })

  test('HTML in labels stays characters (drawn as text nodes later)', () => {
    const entry = variant('columns', [
      { key: 'a', label: '<img src=x onerror=alert(1)>', format: 'text' },
    ])
    expect((one(entry).screens?.[0] as TableTimelineScreen | undefined)?.columns[0]?.label).toBe(
      '<img src=x onerror=alert(1)>',
    )
  })

  test('cleanText', () => {
    expect(cleanText('a​b', 10)).toBe('a b')
    expect(cleanText('  ', 10)).toBeUndefined()
    expect(cleanText(1, 10)).toBeUndefined()
    expect(cleanText('😀😀😀', 2)).toBe('😀…')
  })
})

describe('links: second pass', () => {
  test('a link to a screen not in this manifest is dropped with a warning', () => {
    const entry = variant('links', [
      { from: 'row', label: 'L', screen: 'queues', filters: { id: '{id}' } },
      ...inspectorScreen.links,
    ])
    const { screens, warnings } = one(entry)
    const timeline = screens?.[0] as TableTimelineScreen | undefined
    expect(timeline?.links?.map((l) => l.screen)).toEqual(['inspector', 'inspector'])
    expect(warnings).toEqual([
      '$.screens "inspector" links to "queues", not a table screen here; dropped',
    ])
  })

  test('a link to a grid screen is dropped (only timelines take filters)', () => {
    const entry = variant('links', [
      { from: 'row', label: 'L', screen: 'dashboards.sales', filters: {} },
    ])
    const { screens } = parse({ screensVersion: 1, screens: [salesScreen, entry] })
    expect((screens?.[1] as TableTimelineScreen | undefined)?.links).toEqual([])
  })

  test('link filters the target does not declare are dropped', () => {
    const entry = variant('links', [
      {
        from: 'row',
        label: 'L',
        screen: 'inspector',
        filters: { request_id: '{requestId}', other: 'x' },
      },
    ])
    const timeline = one(entry).screens?.[0] as TableTimelineScreen
    expect({ ...timeline.links?.[0]?.filters }).toEqual({ request_id: '{requestId}' })
  })
})

describe('navigation links', () => {
  const nav = (link: Record<string, unknown>) =>
    parse({
      screensVersion: 1,
      navigation: [{ name: 'billing', label: 'Billing', path: '/billing', order: 1, ...link }],
    })

  test('kept; a bad icon is left out; badge text cleaned', () => {
    expect(nav({ icon: 'BAD ICON', badge: '‮3' }).navigation).toEqual([
      { name: 'billing', label: 'Billing', path: '/billing', order: 1, badge: '3' },
    ])
  })

  test.each([
    ['name not an id', { name: 'Billing!' }],
    ['label empty', { label: '' }],
    ['path off-site', { path: 'https://evil.example' }],
    ['path protocol-relative', { path: '//evil.example' }],
    ['order missing', { order: undefined }],
    ['group not text', { group: 5 }],
  ])('%s → dropped', (_name, link) => {
    const result = nav(link)
    expect(result.navigation).toBeUndefined()
    expect(result.warnings).toHaveLength(1)
  })

  test("a repeated name, or a screen's path, is dropped", () => {
    const { navigation, warnings } = parse({
      screensVersion: 1,
      screens: [inspectorScreen],
      navigation: [
        { name: 'a', label: 'A', path: '/a', order: 1 },
        { name: 'a', label: 'A2', path: '/a2', order: 1 },
        { name: 'b', label: 'B', path: '/inspector', order: 1 },
      ],
    })
    expect(navigation?.map((n) => n.name)).toEqual(['a'])
    expect(warnings).toHaveLength(2)
  })
})

describe('parseManifest integration', () => {
  test('screens are kept on the manifest; the resources are untouched', () => {
    const parsed = parseManifest(manifestWithScreens())
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.manifest.resources).toHaveLength(manifest.resources.length)
    expect(screensOf(parsed.manifest).map((s) => s.id)).toEqual(['dashboards.sales', 'inspector'])
    expect(navigationOf(parsed.manifest).map((n) => n.name)).toEqual(['billing'])
    expect(screenAt(parsed.manifest, '/inspector/')?.id).toBe('inspector')
    expect(screenAt(parsed.manifest, '/inspector/x')).toBeUndefined()
  })

  test('a manifest without screens has no screen members (old framework + new ui)', () => {
    const parsed = parseManifest(JSON.parse(JSON.stringify(manifest)))
    if (!parsed.ok) throw new Error('fixture must parse')
    expect(parsed.manifest).not.toHaveProperty('screens')
    expect(parsed.manifest).not.toHaveProperty('navigation')
    expect(screensOf(parsed.manifest)).toEqual([])
  })

  test('broken screens never refuse the manifest', () => {
    const parsed = parseManifest(manifestWithScreens({ screens: ['x', 1, null, { id: 1 }] }))
    expect(parsed.ok).toBe(true)
    if (parsed.ok) expect(parsed.warnings).toHaveLength(4)
  })
})

describe('sidebar and palette', () => {
  const parsed = parseManifest(manifestWithScreens())
  const m = (parsed.ok ? parsed.manifest : manifest) as UiManifest

  test('screens with nav and navigation links become entries, without can()', () => {
    const entries = screenSidebarEntries(m)
    expect(entries).toEqual([
      {
        name: 'screen:dashboards.sales',
        label: 'Sales',
        path: '/dashboards/sales',
        icon: 'layout-dashboard',
        group: 'Dashboards',
        order: 100,
        permission: SERVER_FILTERED,
      },
      {
        name: 'screen:inspector',
        label: 'Inspector',
        path: '/inspector',
        icon: 'activity',
        group: 'Developer',
        order: 10,
        permission: SERVER_FILTERED,
      },
      {
        name: 'nav:billing',
        label: 'Billing',
        path: '/billing',
        icon: 'credit-card',
        group: 'Account',
        order: 50,
        permission: SERVER_FILTERED,
      },
    ])
    // The default can() denies everything: screens still show (the server decided).
    const names = sidebarEntries(m).map((e) => e.name)
    expect(names).toContain('screen:inspector')
    expect(names).toContain('nav:billing')
  })

  test('screens without nav are in the palette only', () => {
    const hidden = {
      ...m,
      screens: [{ ...screensOf(m)[1], nav: undefined }],
    } as unknown as UiManifest
    expect(screenSidebarEntries(hidden).map((e) => e.name)).toEqual(['nav:billing'])
    expect(screenPaletteEntries(hidden).map((e) => e.path)).toEqual(['/inspector'])
    expect(screenPaletteEntries(m)).toEqual([])
  })
})

describe('path and key rules', () => {
  test('isSameSitePath', () => {
    expect(isSameSitePath('/a/b-c_d.e~f')).toBe(true)
    expect(isSameSitePath('/a/{id}', 'id')).toBe(true)
    for (const bad of [
      '/',
      '',
      'a',
      '//a',
      '/a//b',
      '/a/',
      '/a/..',
      '/./a',
      '/a?b',
      '/a#b',
      '/a%20',
      '/a\\b',
      '/a b',
      '/a/{id}',
      'http://x/a',
    ])
      expect(isSameSitePath(bad, bad.includes('{') ? undefined : 'id'), bad).toBe(false)
    expect(isSameSitePath('/a/{other}', 'id')).toBe(false)
  })

  test('isDataKey', () => {
    expect(isDataKey('content.sql')).toBe(true)
    expect(isDataKey('a.b.c.d')).toBe(true)
    for (const bad of [
      '',
      'a.b.c.d.e',
      '__proto__',
      'a.prototype',
      'constructor',
      '1a',
      'a-b',
      'a..b',
      'a.',
    ])
      expect(isDataKey(bad), bad).toBe(false)
  })
})

describe('fuzz', () => {
  const hostile = fc.constantFrom(
    '//evil.example',
    'https://evil.example/x',
    'javascript:alert(1)',
    '/\\evil.example',
    '/%2e%2e/admin',
    '/a/../b',
    '/a/./b',
    '__proto__',
    'constructor',
    '<script>alert(1)</script>',
    '‮evil',
    '/a?x=1',
    '',
  )
  const anyValue = fc.oneof(hostile, fc.string(), fc.integer(), fc.constant(null), fc.object())

  test('never throws, and every kept entry obeys the rules (random members)', () => {
    const memberPaths = [
      'id',
      'path',
      'title',
      'list.endpoint',
      'list.cursorParam',
      'list.limitParam',
      'rowKey',
      'timeField',
      'detail.endpoint',
      'columns',
      'filters',
      'tabs',
      'links',
      'nav',
      'refresh.seconds',
    ]
    fc.assert(
      fc.property(fc.constantFrom(...memberPaths), anyValue, (path, value) => {
        const result = one(variant(path, value))
        for (const screen of result.screens ?? []) assertSafe(screen)
      }),
      { numRuns: 1000 },
    )
  })

  test('never throws on arbitrary JSON in the screen members', () => {
    fc.assert(
      fc.property(
        fc.jsonValue(),
        fc.jsonValue(),
        fc.jsonValue(),
        (version, screens, navigation) => {
          const parsed = parseManifest({
            ...manifestWithScreens(),
            screensVersion: version,
            screens,
            navigation,
          })
          expect(parsed.ok).toBe(true)
        },
      ),
      { numRuns: 500 },
    )
  })

  test('arbitrary entries shaped like a timeline never yield an unsafe screen', () => {
    fc.assert(
      fc.property(
        fc.record({
          endpoint: fc.oneof(hostile, fc.string()),
          key: fc.oneof(hostile, fc.string()),
          path: fc.oneof(hostile, fc.string()),
        }),
        ({ endpoint, key, path }) => {
          const entry = variant('list.endpoint', endpoint)
          entry['rowKey'] = key
          entry['path'] = path
          for (const screen of one(entry).screens ?? []) assertSafe(screen)
        },
      ),
      { numRuns: 1000 },
    )
  })
})

/** What every kept screen guarantees. */
function assertSafe(screen: {
  readonly id: string
  readonly path: string
  readonly type: string
}): void {
  expect(isSameSitePath(screen.path)).toBe(true)
  if (screen.type === 'table-timeline') {
    const timeline = screen as TableTimelineScreen
    expect(isSameSitePath(timeline.list.endpoint)).toBe(true)
    expect(isDataKey(timeline.rowKey)).toBe(true)
    if (timeline.detail)
      expect(isSameSitePath(timeline.detail.endpoint, timeline.rowKey)).toBe(true)
    for (const c of timeline.columns) expect(isDataKey(c.key)).toBe(true)
    expect(timeline.title).not.toMatch(/[‪-‮⁦-⁩]/)
  }
}
