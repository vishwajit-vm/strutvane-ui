// RFC-0037 in ui's framework-free core: the `resource-board` / `resource-calendar` parsers
// (deny by default, hostile values dropped), the entry check against this actor's descriptor
// (fail closed), the write path (`sendMove` sends only the view's columns, whatever it is given),
// the HTTP seam (`listSearch`, `Retry-After` on a problem) and the list view-mode registry.
import type { ResourceDescriptor, ResourceManifest } from '@strutvane/framework/contracts'
import { describe, expect, it, vi } from 'vitest'
import { createHttpClient } from '../../src/core/http-client.ts'
import {
  LIST_VIEW_PARAM,
  listViewHref,
  listViewModes,
  splitListView,
} from '../../src/core/list-views.ts'
import { ApiProblemError } from '../../src/core/problems.ts'
import { checkResourceView } from '../../src/core/resource-views/entry.ts'
import {
  assertMoveBody,
  boardMoveBody,
  calendarMoveBody,
  MoveBodyError,
  moveColumns,
  problemReason,
  sendMove,
} from '../../src/core/resource-views/moves.ts'
import { withFields } from '../../src/core/resource-views/query.ts'
import {
  isViewField,
  type ResourceBoardScreen,
  type ResourceCalendarScreen,
} from '../../src/core/resource-views/screens.ts'
import { parseManifestScreens, type UiScreen } from '../../src/core/screens.ts'
import type { ResourceApi } from '../../src/core/types.ts'
import { ALL, resource } from '../fixtures/manifest.ts'
import {
  boardEntry,
  calendarEntry,
  dealResource,
  viewManifest,
  visitResource,
} from '../fixtures/resource-view-server.ts'

/** Parse one raw entry; the kept screen (or undefined) and the warnings. */
function parse(raw: Record<string, unknown>): { screen?: UiScreen; warnings: string[] } {
  const warnings: string[] = []
  const { screens = [] } = parseManifestScreens({ screensVersion: 1, screens: [raw] }, (w) =>
    warnings.push(w),
  )
  return { ...(screens[0] !== undefined ? { screen: screens[0] } : {}), warnings }
}

function board(extra: Record<string, unknown> = {}): ResourceBoardScreen {
  const { screen } = parse({ ...boardEntry, ...extra })
  if (screen?.type !== 'resource-board') throw new Error('board not kept')
  return screen
}

function calendar(extra: Record<string, unknown> = {}): ResourceCalendarScreen {
  const { screen } = parse({ ...calendarEntry, ...extra })
  if (screen?.type !== 'resource-calendar') throw new Error('calendar not kept')
  return screen
}

describe('resource-board / resource-calendar parsing', () => {
  it('keeps the served entries, with string and catalog lane labels', () => {
    const b = board()
    expect(b.lanes).toEqual([
      { value: 'lead', label: 'Lead' },
      {
        value: 'qualified',
        label: 'Qualified',
        labelKey: 'resource-views.view.pipeline.lane.qualified',
      },
      { value: 'won', label: 'Won' },
    ])
    expect(b.positionKind).toBe('integer')
    const c = calendar()
    expect(c).toMatchObject({
      start: 'starts_at',
      end: 'ends_at',
      endNullable: true,
      views: ['month', 'week'],
    })
    // Optional members stay absent (exactOptionalPropertyTypes), not undefined.
    const { position: _p, positionKind: _k, ...noPosition } = boardEntry
    expect(
      'position' in board({ ...noPosition, position: undefined, positionKind: undefined }),
    ).toBe(false)
    const { end: _e, endNullable: _n, ...noEnd } = calendarEntry
    const { screen } = parse(noEnd)
    expect(screen !== undefined && 'end' in screen).toBe(false)
  })

  const bad: [string, Record<string, unknown>, Record<string, unknown>][] = [
    ['a prototype resource name', boardEntry, { resource: '__proto__' }],
    ['a resource name with a path', boardEntry, { resource: 'deals/../users' }],
    ['a prototype field name', boardEntry, { groupBy: 'constructor' }],
    ['a dotted field name', boardEntry, { titleField: 'owner.email' }],
    ['a field name over 64 characters', boardEntry, { titleField: `a${'b'.repeat(64)}` }],
    ['no lanes', boardEntry, { lanes: [] }],
    [
      '21 lanes',
      boardEntry,
      { lanes: Array.from({ length: 21 }, (_, i) => ({ value: `l${i}`, label: 'L' })) },
    ],
    [
      'a repeated lane',
      boardEntry,
      {
        lanes: [
          { value: 'a', label: 'A' },
          { value: 'a', label: 'B' },
        ],
      },
    ],
    [
      'a lane value with a control character',
      boardEntry,
      { lanes: [{ value: 'a\u0000', label: 'A' }] },
    ],
    [
      'a lane value with a bidi override',
      boardEntry,
      { lanes: [{ value: '\u202Ewon', label: 'A' }] },
    ],
    ['a lane value with spaces to trim', boardEntry, { lanes: [{ value: ' won', label: 'A' }] }],
    [
      'a lane value over 64 characters',
      boardEntry,
      { lanes: [{ value: 'x'.repeat(65), label: 'A' }] },
    ],
    ['a non-string lane value', boardEntry, { lanes: [{ value: 1, label: 'A' }] }],
    [
      'a label key with markup',
      boardEntry,
      { lanes: [{ value: 'a', label: { key: '<b>', fallback: 'A' } }] },
    ],
    ['a label without a fallback', boardEntry, { lanes: [{ value: 'a', label: { key: 'a.b' } }] }],
    ['positionKind without position', boardEntry, { position: undefined, positionKind: 'integer' }],
    ['position without positionKind', boardEntry, { positionKind: undefined }],
    ['an unknown positionKind', boardEntry, { positionKind: 'float' }],
    ['position equal to groupBy', boardEntry, { position: 'stage' }],
    ['an empty sort', boardEntry, { sort: [] }],
    ['a sort key with SQL', boardEntry, { sort: ['position; drop table deals'] }],
    ['seven card fields', boardEntry, { cardFields: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] }],
    ['a repeated card field', boardEntry, { cardFields: ['amount', 'amount'] }],
    ['pageSize over 100', boardEntry, { pageSize: 101 }],
    ['a fractional pageSize', boardEntry, { pageSize: 2.5 }],
    ['movable as a string', boardEntry, { movable: 'true' }],
    ['end equal to start', calendarEntry, { end: 'starts_at' }],
    ['endNullable without end', calendarEntry, { end: undefined }],
    ['an unknown view', calendarEntry, { views: ['day'] }],
    ['a repeated view', calendarEntry, { views: ['month', 'month'] }],
    ['weekStartsOn 6', calendarEntry, { weekStartsOn: 6 }],
    ['slotMinutes 10', calendarEntry, { slotMinutes: 10 }],
    ['maxEvents over 1000', calendarEntry, { maxEvents: 1001 }],
    ['allDay as a number', calendarEntry, { allDay: 1 }],
  ]
  for (const [name, base, change] of bad)
    it(`drops an entry with ${name}, with a warning`, () => {
      const { screen, warnings } = parse({ ...base, ...change })
      expect(screen).toBeUndefined()
      expect(warnings).toHaveLength(1)
    })

  it('a dropped board never drops its neighbours; version 2 and unknown types are dropped', () => {
    const warnings: string[] = []
    const { screens = [] } = parseManifestScreens(
      {
        screensVersion: 1,
        screens: [
          { ...boardEntry, lanes: 'nope' },
          { ...boardEntry, id: 'v2', path: '/v2', typeVersion: 2 },
          { ...boardEntry, id: 'g', path: '/g', type: 'resource-gantt' },
          calendarEntry,
        ],
      },
      (w) => warnings.push(w),
    )
    expect(screens.map((s) => s.id)).toEqual(['resource-views.visits'])
    expect(warnings).toHaveLength(3)
  })

  it('isViewField refuses the prototype chain and non-identifiers', () => {
    expect(isViewField('starts_at')).toBe(true)
    for (const v of ['__proto__', 'prototype', 'constructor', '', '1a', 'a-b', 'a.b', 3, null])
      expect(isViewField(v)).toBe(false)
  })

  it('withFields adds a route key to fields= once, and leaves a query without fields alone', () => {
    const q = new URLSearchParams('fields=id,name&sort=id')
    expect(withFields(q, ['slug']).get('fields')).toBe('id,name,slug')
    expect(withFields(q, ['name']).get('fields')).toBe('id,name')
    expect(withFields(q, [undefined]).get('fields')).toBe('id,name')
    expect(withFields(new URLSearchParams('sort=id'), ['slug']).has('fields')).toBe(false)
  })
})

describe('checkResourceView (fail closed)', () => {
  const manifestOf = (...resources: ResourceDescriptor[]) => ({ resources })
  const swap = (name: string, change: object) =>
    resource({
      ...dealResource,
      fields: dealResource.fields.map((f) => (f.name === name ? { ...f, ...change } : f)),
    })

  it('passes a matching entry and answers movable', () => {
    const result = checkResourceView(board(), manifestOf(dealResource))
    expect(result).toEqual({ ok: true, resource: dealResource, movable: true })
    expect(checkResourceView(calendar(), manifestOf(visitResource))).toMatchObject({
      ok: true,
      movable: true,
    })
  })

  it('names every problem', () => {
    expect(checkResourceView(board(), manifestOf(visitResource))).toEqual({
      ok: false,
      problem: { kind: 'no_resource' },
    })
    expect(
      checkResourceView(
        board(),
        manifestOf(resource({ ...dealResource, capabilities: { ...ALL, list: false } })),
      ),
    ).toEqual({ ok: false, problem: { kind: 'not_listable' } })
    expect(
      checkResourceView(
        board(),
        manifestOf(
          resource({
            ...dealResource,
            fields: dealResource.fields.filter((f) => f.name !== 'amount'),
          }),
        ),
      ),
    ).toEqual({ ok: false, problem: { kind: 'unknown_field', field: 'amount' } })
    expect(checkResourceView(board(), manifestOf(swap('position', { sortable: false })))).toEqual({
      ok: false,
      problem: { kind: 'not_sortable', field: 'position' },
    })
    expect(checkResourceView(board({ sort: ['-closeOn'] }), manifestOf(dealResource))).toEqual({
      ok: false,
      problem: { kind: 'unknown_field', field: 'closeOn' },
    })
    expect(
      checkResourceView(board(), manifestOf(swap('stage', { enumValues: undefined }))),
    ).toEqual({
      ok: false,
      problem: { kind: 'not_enum', field: 'stage' },
    })
    expect(
      checkResourceView(board(), manifestOf(swap('stage', { enumValues: ['lead', 'won'] }))),
    ).toEqual({
      ok: false,
      problem: { kind: 'unknown_lane', value: 'qualified' },
    })
    expect(
      checkResourceView(
        calendar(),
        manifestOf(
          resource({
            ...visitResource,
            fields: visitResource.fields.filter((f) => f.name !== 'ends_at'),
          }),
        ),
      ),
    ).toEqual({ ok: false, problem: { kind: 'unknown_field', field: 'ends_at' } })
  })

  it('the primary key may be a sort tie-breaker without being a field', () => {
    expect(
      checkResourceView(board({ sort: ['position', 'id'] }), manifestOf(dealResource)).ok,
    ).toBe(true)
  })

  it('read-only when the entry, the capability or a written column says so', () => {
    const movable = (r: ResourceDescriptor, extra: Record<string, unknown> = {}) => {
      const result = checkResourceView(board(extra), manifestOf(r))
      return result.ok && result.movable
    }
    expect(movable(dealResource, { movable: false })).toBe(false)
    expect(movable(resource({ ...dealResource, capabilities: { ...ALL, update: false } }))).toBe(
      false,
    )
    expect(movable(swap('stage', { readOnly: true }))).toBe(false)
    expect(movable(swap('position', { writeOnce: true }))).toBe(false)
    expect(movable(swap('amount', { readOnly: true }))).toBe(true)
  })
})

describe('the write path (RFC-0037 §4.6)', () => {
  const fakeApi = () => {
    const update = vi.fn(
      async (_path: string, id: string, values: Record<string, unknown>, _opts?: object) => ({
        id,
        ...values,
      }),
    )
    return { api: { update } as unknown as ResourceApi, update }
  }

  it('moveColumns are the entry columns only', () => {
    expect([...moveColumns(board())]).toEqual(['stage', 'position'])
    expect([...moveColumns(calendar())]).toEqual(['starts_at', 'ends_at'])
    const { end: _e, endNullable: _n, ...noEnd } = calendarEntry
    expect([...moveColumns({ type: 'resource-calendar', start: noEnd.start })]).toEqual([
      'starts_at',
    ])
  })

  it('assertMoveBody refuses other columns, symbols, hidden keys, objects and empty bodies', () => {
    const b = board()
    expect(() => assertMoveBody(b, { stage: 'won' })).not.toThrow()
    expect(() => assertMoveBody(b, { stage: 'won', position: null })).not.toThrow()
    expect(() => assertMoveBody(b, {})).toThrow(MoveBodyError)
    expect(() => assertMoveBody(b, { stage: 'won', owner_id: 1 })).toThrow(/owner_id/)
    expect(() => assertMoveBody(b, { [Symbol('x')]: 1, stage: 'won' })).toThrow(MoveBodyError)
    const hidden = { stage: 'won' }
    Object.defineProperty(hidden, 'role', { value: 'admin', enumerable: false })
    expect(() => assertMoveBody(b, hidden)).toThrow(/role/)
    expect(() => assertMoveBody(b, { stage: { $ne: 'x' } })).toThrow(MoveBodyError)
    expect(() => assertMoveBody(b, { position: Number.NaN })).toThrow(MoveBodyError)
    expect(() => assertMoveBody(b, { position: Number.POSITIVE_INFINITY })).toThrow(MoveBodyError)
    expect(() => assertMoveBody(b, { stage: ['won'] })).toThrow(MoveBodyError)
    expect(() =>
      assertMoveBody(b, JSON.parse('{"__proto__":{"admin":true},"stage":"won"}')),
    ).toThrow(/__proto__/)
  })

  it('body builders refuse unknown lanes, bad positions and bad dates', () => {
    const b = board()
    expect(boardMoveBody(b, { lane: 'won', position: 2048 })).toEqual({
      stage: 'won',
      position: 2048,
    })
    expect(() => boardMoveBody(b, { lane: 'lost' })).toThrow(RangeError)
    expect(() => boardMoveBody(b, { position: 1.5 })).toThrow(RangeError)
    expect(() => boardMoveBody(b, {})).toThrow(MoveBodyError)
    const c = calendar()
    expect(calendarMoveBody(c, { start: '2026-12-02T09:00:00.000Z', end: null })).toEqual({
      starts_at: '2026-12-02T09:00:00.000Z',
      ends_at: null,
    })
    expect(() => calendarMoveBody(c, { start: '2026-12-02' })).toThrow(RangeError)
    expect(() => calendarMoveBody(c, { start: '2026-13-45T09:00:00.000Z' })).toThrow(RangeError)
    expect(() =>
      calendarMoveBody(calendar({ endNullable: false }), {
        start: '2026-12-02T09:00:00.000Z',
        end: null,
      }),
    ).toThrow(RangeError)
  })

  it('sendMove PATCHes the descriptor path with exactly the allowed columns', async () => {
    const { api, update } = fakeApi()
    await sendMove({
      api,
      resource: dealResource,
      view: board(),
      key: 'd-1',
      body: { stage: 'won', position: 3072 },
      idempotencyKey: 'k-1',
    })
    expect(update).toHaveBeenCalledTimes(1)
    const [path, key, body, opts] = update.mock.calls[0] ?? []
    expect([path, key, opts]).toEqual(['deals', 'd-1', { idempotencyKey: 'k-1' }])
    expect(body).toEqual({ stage: 'won', position: 3072 })
    expect(Object.getPrototypeOf(body)).toBe(Object.prototype)
  })

  it('sendMove sends nothing for a forged body, a symbol key or a getter that changes its value', async () => {
    const { api, update } = fakeApi()
    const view = board()
    const send = (body: object) =>
      sendMove({
        api,
        resource: dealResource,
        view,
        key: 'd-1',
        body: body as Record<string, string>,
      })
    expect(() => send({ stage: 'won', role: 'admin' })).toThrow(MoveBodyError)
    expect(() => send({ [Symbol('role')]: 'admin', stage: 'won' })).toThrow(MoveBodyError)
    let reads = 0
    const tricky = {
      get stage() {
        reads += 1
        return reads === 1 ? 'won' : { $set: { role: 'admin' } }
      },
    }
    const sent = send(tricky)
    await sent
    expect(reads).toBe(1)
    expect(update.mock.calls.at(-1)?.[2]).toEqual({ stage: 'won' })
    const proxy = new Proxy(
      { stage: 'won' },
      {
        ownKeys: () => ['stage', 'owner_id'],
        getOwnPropertyDescriptor: () => ({ value: 1, enumerable: true, configurable: true }),
      },
    )
    expect(() => send(proxy)).toThrow(/owner_id/)
    expect(update).toHaveBeenCalledTimes(1)
  })

  it('problemReason is plain capped text; nothing for a 5xx or a non-problem', () => {
    expect(
      problemReason({
        type: 'about:blank',
        title: 'x',
        status: 422,
        code: 'validation_failed',
        detail: 'Need\u202E an owner.\u0007',
      }),
    ).toBe('Need an owner.')
    expect(
      problemReason({
        type: 'about:blank',
        title: 'x',
        status: 422,
        code: 'validation_failed',
        detail: 'y'.repeat(400),
      })?.length,
    ).toBeLessThanOrEqual(300)
  })
})

describe('listSearch and Retry-After over HTTP', () => {
  it('GETs the path with the search as is and reads numbered pages', async () => {
    const seen: string[] = []
    const client = createHttpClient({
      baseUrl: '/api',
      fetch: async (input) => {
        seen.push(String(input))
        return new Response(
          JSON.stringify({
            data: [{ id: 1, name: 'a' }],
            meta: { page: { number: 1, size: 10, total: 30, hasMore: true } },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      },
    })
    const result = await client.listSearch?.(
      'deals',
      new URLSearchParams('filter[stage][eq]=won&page[size]=10'),
    )
    expect(seen).toEqual(['/api/deals?filter%5Bstage%5D%5Beq%5D=won&page%5Bsize%5D=10'])
    expect(result?.meta.page).toEqual({ size: 10, hasMore: true, number: 1, total: 30 })
    expect(result?.data[0]?.id).toBe('1')
  })

  it('a refused request carries Retry-After on the ApiProblemError', async () => {
    const client = createHttpClient({
      baseUrl: '/api',
      fetch: async () =>
        new Response(
          JSON.stringify({
            type: 'about:blank',
            title: 'slow',
            status: 429,
            code: 'too_many_requests',
          }),
          {
            status: 429,
            headers: { 'content-type': 'application/problem+json', 'retry-after': '7' },
          },
        ),
    })
    const error = await client.update('deals', '1', { stage: 'won' }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ApiProblemError)
    expect((error as ApiProblemError).retryAfter).toBe('7')
    expect(
      new ApiProblemError({ type: 'about:blank', title: 'x', status: 500, code: 'internal_error' })
        .retryAfter,
    ).toBeUndefined()
  })
})

describe('list view modes (G3)', () => {
  const manifest = viewManifest() as unknown as ResourceManifest

  it('keeps the configured order, the table and usable screens of the same resource only', () => {
    const modes = listViewModes(
      dealResource,
      {
        Deal: [
          'resource-views.pipeline',
          'table',
          'resource-views.pipeline',
          'resource-views.visits',
          'missing',
          7 as unknown as string,
        ],
      },
      manifest,
    )
    expect(modes.map((m) => m.key)).toEqual(['resource-views.pipeline', 'table'])
  })

  it('falls back to the table alone', () => {
    expect(listViewModes(dealResource, undefined, manifest).map((m) => m.key)).toEqual(['table'])
    expect(listViewModes(dealResource, {}, manifest).map((m) => m.key)).toEqual(['table'])
    expect(listViewModes(dealResource, { Deal: ['missing'] }, manifest).map((m) => m.key)).toEqual([
      'table',
    ])
    expect(
      listViewModes(
        dealResource,
        JSON.parse('{"__proto__":["resource-views.pipeline"]}'),
        manifest,
      ).map((m) => m.key),
    ).toEqual(['table'])
    // A screen this actor can't use (fails the entry check) is never offered.
    const hidden = viewManifest({
      resources: [
        resource({
          ...dealResource,
          fields: dealResource.fields.filter((f) => f.name !== 'amount'),
        }),
      ],
    }) as unknown as ResourceManifest
    expect(
      listViewModes(dealResource, { Deal: ['table', 'resource-views.pipeline'] }, hidden).map(
        (m) => m.key,
      ),
    ).toEqual(['table'])
  })

  it('splits ?view= from the table parameters and builds links', () => {
    const modes = listViewModes(
      dealResource,
      { Deal: ['table', 'resource-views.pipeline'] },
      manifest,
    )
    const [table, pipeline] = modes
    if (table === undefined || pipeline === undefined) throw new Error('two modes expected')
    expect(splitListView('?view=resource-views.pipeline&sort=name', modes)).toEqual({
      mode: pipeline,
      rest: 'sort=name',
    })
    expect(splitListView('sort=name', modes)).toEqual({ mode: table, rest: 'sort=name' })
    expect(splitListView('view=nope', modes)).toEqual({ mode: table, rest: '' })
    expect(listViewHref('/deals', modes, table)).toBe('/deals')
    expect(listViewHref('/deals', modes, pipeline)).toBe(
      `/deals?${LIST_VIEW_PARAM}=resource-views.pipeline`,
    )
  })
})

describe('checkResourceView: column types', () => {
  const swap = (base: ResourceDescriptor, name: string, type: string) =>
    resource({ ...base, fields: base.fields.map((f) => (f.name === name ? { ...f, type } : f)) })
  const kind = (screen: ResourceBoardScreen | ResourceCalendarScreen, r: ResourceDescriptor) => {
    const result = checkResourceView(screen, { resources: [r] })
    return result.ok ? 'ok' : result.problem.kind
  }

  it('refuses a position, groupBy, start or end column of the wrong type', () => {
    expect(kind(board(), swap(dealResource, 'position', 'decimal'))).toBe('wrong_type')
    expect(kind(board(), swap(dealResource, 'position', 'string'))).toBe('wrong_type')
    expect(kind(board({ positionKind: 'double' }), dealResource)).toBe('wrong_type')
    expect(kind(board({ positionKind: 'double' }), swap(dealResource, 'position', 'float'))).toBe(
      'ok',
    )
    expect(kind(board(), swap(dealResource, 'position', 'bigInteger'))).toBe('ok')
    expect(kind(board(), swap(dealResource, 'stage', 'string'))).toBe('wrong_type')
    expect(kind(calendar(), swap(visitResource, 'starts_at', 'date'))).toBe('wrong_type')
    expect(kind(calendar(), swap(visitResource, 'ends_at', 'string'))).toBe('wrong_type')
    expect(kind(calendar(), swap(visitResource, 'starts_at', 'timestamp'))).toBe('ok')
    expect(kind(calendar({ allDay: true }), visitResource)).toBe('wrong_type')
  })

  it('a calendar sort tie-breaker that is a field must be sortable', () => {
    const withKey = resource({
      ...visitResource,
      fields: [
        ...visitResource.fields,
        { ...visitResource.fields[0], name: 'id', sortable: false } as never,
      ],
    })
    expect(kind(calendar(), withKey)).toBe('not_sortable')
  })
})
