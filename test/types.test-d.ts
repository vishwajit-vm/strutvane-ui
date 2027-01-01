// Type-level tests: the public API accepts correct use and rejects misuse at compile time.
import type { FieldDescriptor, ListQuery, ResourceManifest } from '@strutvane/framework/contracts'
import { describe, expectTypeOf, test } from 'vitest'
import {
  type AccountClient,
  type AccountFeatures,
  type AccountState,
  type ApiRecord,
  type BuildResult,
  buildFilter,
  createHttpClient,
  encodeQr,
  type ListState,
  mergeRegistry,
  type PasswordChange,
  parseManifest,
  type QrOptions,
  type Registry,
  type ResourceApi,
  resolveWidget,
  type SimpleFilter,
} from '../src/core/index.ts'
import {
  type Cell,
  type UiOverrides,
  type UserMenuEntry,
  type UserMenuItem,
  userMenuEntries,
  type Widget,
  type WidgetProps,
} from '../src/react/index.ts'

declare const field: FieldDescriptor

describe('core', () => {
  test('buildFilter takes protocol operators only and returns a discriminated result', () => {
    expectTypeOf(buildFilter(field, 'eq', ['x'])).toEqualTypeOf<BuildResult>()
    // @ts-expect-error: not a protocol operator
    buildFilter(field, 'like', ['x'])
    const r = buildFilter(field, 'in', ['a'])
    if (r.ok) expectTypeOf(r.filter).toEqualTypeOf<SimpleFilter>()
    else
      expectTypeOf(r.reason).toEqualTypeOf<
        | 'operator_not_allowed'
        | 'operator_not_supported_for_type'
        | 'invalid_value'
        | 'wrong_value_count'
      >()
  })

  test('SimpleFilter: values match the operator', () => {
    const ok: SimpleFilter[] = [
      { field: 'a', op: 'in', values: ['x', 1] },
      { field: 'a', op: 'between', from: 1, to: 2 },
      { field: 'a', op: 'isNull' },
    ]
    expectTypeOf(ok).toEqualTypeOf<SimpleFilter[]>()
    // @ts-expect-error: `in` needs `values`, not `value`
    const bad: SimpleFilter = { field: 'a', op: 'in', value: 'x' }
    // @ts-expect-error: text operators take strings only
    const bad2: SimpleFilter = { field: 'a', op: 'contains', value: 3 }
    void bad
    void bad2
  })

  test('ListState is readonly', () => {
    const s = {} as ListState
    // @ts-expect-error: readonly
    s.search = 'x'
  })

  test('the HTTP client is a ResourceApi; records always have a string id', () => {
    expectTypeOf(createHttpClient({ baseUrl: 'https://x' })).toEqualTypeOf<ResourceApi>()
    expectTypeOf<ApiRecord['id']>().toEqualTypeOf<string>()
    // @ts-expect-error: baseUrl is required
    createHttpClient({})
    const api = {} as ResourceApi
    expectTypeOf(api.list('x', {} as ListQuery)).resolves.toHaveProperty('data')
  })

  test('parseManifest narrows on ok', () => {
    const r = parseManifest({})
    if (r.ok) expectTypeOf(r.manifest).toEqualTypeOf<ResourceManifest>()
    else expectTypeOf(r.errors).toEqualTypeOf<readonly string[]>()
  })

  test('registries are generic over the component type', () => {
    const reg = {} as Registry<number, string>
    expectTypeOf(resolveWidget(reg, { name: 'X' }, field)).toEqualTypeOf<number>()
    // @ts-expect-error: overrides must use the same component type
    mergeRegistry(reg, { widgets: { a: 'not a number' } })
  })
})

const W: Widget = (p) => {
  expectTypeOf(p.id).toEqualTypeOf<string>()
  return null
}
const C: Cell = () => null

describe('react', () => {
  test('widgets and cells receive typed props; overrides are checked', () => {
    expectTypeOf<WidgetProps['onChange']>().toEqualTypeOf<(value: unknown) => void>()
    const overrides: UiOverrides = { fieldWidgets: { 'Invoice.amount': W }, cells: { money: C } }
    void overrides
    // @ts-expect-error: a cell is not a widget
    const wrong: UiOverrides = { widgets: { x: 42 } }
    void wrong
  })
})

describe('many-to-many relations (RFC-0011)', () => {
  test('a relation is readonly, has one known kind, and needs its pivot', async () => {
    const { linkKeyValue, manyToManyRelationsOf } = await import('../src/core/index.ts')
    type Relation = import('../src/core/index.ts').ManyToManyRelation
    expectTypeOf<Relation['kind']>().toEqualTypeOf<'manyToMany'>()
    expectTypeOf<Relation['pivot']['capabilities']>().toEqualTypeOf<{
      readonly list: boolean
      readonly attach: boolean
      readonly detach: boolean
    }>()
    expectTypeOf(manyToManyRelationsOf).returns.toEqualTypeOf<readonly Relation[]>()
    expectTypeOf(linkKeyValue).returns.toEqualTypeOf<string | number>()
    const relation = {} as Relation
    // @ts-expect-error: readonly
    relation.name = 'x'
    // @ts-expect-error: readonly
    relation.pivot.capabilities.attach = true
    // @ts-expect-error: only manyToMany is a kind the UI renders
    const other: Relation = { ...relation, kind: 'hasMany' }
    // @ts-expect-error: the pivot is required
    const noPivot: Relation = {
      name: 'tags',
      kind: 'manyToMany',
      label: 'Tags',
      target: 'Tag',
      titleField: 'name',
    }
    void other
    void noPivot
  })

  test('the link section takes a record and a resource', async () => {
    const { ManyToManyLinks, RecordLinks } = await import('../src/react/index.ts')
    expectTypeOf(RecordLinks).parameter(0).toHaveProperty('record').toEqualTypeOf<ApiRecord>()
    expectTypeOf(ManyToManyLinks).parameter(0).toHaveProperty('relation')
  })
})

describe('admin screens (RFC-0016)', () => {
  test('a UiScreen narrows by type; members are readonly; the manifest keeps them typed', async () => {
    const core = await import('../src/core/index.ts')
    type Screen = import('../src/core/index.ts').UiScreen
    const screen = {} as Screen
    if (screen.type === 'table-timeline') {
      expectTypeOf(screen.list.pageSize.max).toEqualTypeOf<number>()
      expectTypeOf(screen.typeVersion).toEqualTypeOf<1>()
      // @ts-expect-error: a timeline has no layout
      void screen.layout
      // @ts-expect-error: readonly
      screen.rowKey = 'x'
    } else if (screen.type === 'widget-grid') {
      expectTypeOf(screen.layout.endpoint).toEqualTypeOf<string>()
      // @ts-expect-error: readonly
      screen.layout.endpoint = '//evil.example'
    }
    // @ts-expect-error: only the known types are UiScreens
    const kanban: Screen = { id: 'k', type: 'kanban', typeVersion: 1, path: '/k', title: 'K' }
    void kanban
    expectTypeOf(core.screensOf).returns.toEqualTypeOf<readonly Screen[]>()
    expectTypeOf(core.fillEndpoint).returns.toEqualTypeOf<string | undefined>()
    expectTypeOf(core.readWidgetValue)
      .parameter(1)
      .toEqualTypeOf<'stat' | 'line' | 'bar' | 'table'>()
  })

  test('the screen client is GET-only', async () => {
    type Client = import('../src/core/index.ts').ScreenClient
    const client = {} as Client
    expectTypeOf(client.get).returns.toEqualTypeOf<Promise<unknown>>()
    // @ts-expect-error: no writes on screens (RFC-0016 §6.2)
    void client.post
    // @ts-expect-error: params are strings only
    void client.get('/api/x', { limit: 50 })
  })

  test('ScreenPage takes a screen, a client and a scope', async () => {
    const { ScreenPage } = await import('../src/react/index.ts')
    expectTypeOf(ScreenPage).parameter(0).toHaveProperty('scope').toEqualTypeOf<readonly string[]>()
  })
})

describe('board and calendar screens (RFC-0037)', () => {
  test('the new types narrow, are readonly, and keep optional members absent-or-set', () => {
    type Screen = import('../src/core/index.ts').UiScreen
    const screen = {} as Screen
    if (screen.type === 'resource-board') {
      expectTypeOf(screen.lanes[0]?.value).toEqualTypeOf<string | undefined>()
      expectTypeOf(screen.positionKind).toEqualTypeOf<'integer' | 'double' | undefined>()
      // @ts-expect-error: readonly
      screen.groupBy = 'role'
      // @ts-expect-error: a board has no start
      void screen.start
    } else if (screen.type === 'resource-calendar') {
      expectTypeOf(screen.views).toEqualTypeOf<readonly ('month' | 'week')[]>()
      expectTypeOf(screen.slotMinutes).toEqualTypeOf<15 | 30 | 60>()
      // @ts-expect-error: readonly
      screen.start = 'created_at'
    }
  })

  test('sendMove needs the descriptor path and a scalar body; MoveView needs its type', async () => {
    const core = await import('../src/core/index.ts')
    type Input = import('../src/core/index.ts').SendMoveInput
    expectTypeOf<Input['resource']>().toEqualTypeOf<
      Pick<import('@strutvane/framework/contracts').ResourceDescriptor, 'path'>
    >()
    expectTypeOf(core.sendMove).returns.toEqualTypeOf<Promise<ApiRecord>>()
    const api = {} as ResourceApi
    const view: import('../src/core/index.ts').MoveView = {
      type: 'resource-board',
      groupBy: 'stage',
    }
    // @ts-expect-error: a body value must be text, a number or null
    const body: import('../src/core/index.ts').MoveBody = { stage: { $ne: 1 } }
    void core.sendMove({ api, resource: { path: 'deals' }, view, key: '1', body })
    // @ts-expect-error: the path comes from the descriptor, so `resource` is required
    void core.sendMove({ api, view, key: '1', body: { stage: 'won' } })
    // @ts-expect-error: a move view names its type
    const untyped: import('../src/core/index.ts').MoveView = { groupBy: 'stage' }
    void untyped
  })

  test('checkResourceView is a discriminated result; listViews config is per resource name', async () => {
    const core = await import('../src/core/index.ts')
    const result = core.checkResourceView({} as import('../src/core/index.ts').ResourceViewScreen, {
      resources: [],
    })
    if (result.ok) expectTypeOf(result.movable).toEqualTypeOf<boolean>()
    else
      expectTypeOf(result.problem.kind).toEqualTypeOf<
        | 'no_resource'
        | 'not_listable'
        | 'unknown_field'
        | 'not_sortable'
        | 'not_enum'
        | 'unknown_lane'
        | 'wrong_type'
      >()
    expectTypeOf<import('../src/core/index.ts').ListViewsConfig>().toEqualTypeOf<
      Readonly<Record<string, readonly string[]>>
    >()
    const { StrutvaneApp, ResourceCalendar } = await import('../src/react/index.ts')
    expectTypeOf(StrutvaneApp).parameter(0).toHaveProperty('listViews')
    expectTypeOf(ResourceCalendar)
      .parameter(0)
      .toHaveProperty('timeZone')
      .toEqualTypeOf<string | undefined>()
    // @ts-expect-error: modes are names, not components
    const bad: import('../src/core/index.ts').ListViewsConfig = { Deal: [1] }
    void bad
  })
})

declare const account: AccountClient

describe('the account API (user menu, profile, security)', () => {
  test('UserMenuItem: a label and either an in-app link or an action; nothing else', () => {
    const ok: UserMenuItem[] = [
      { id: 'billing', label: 'Billing', to: '/billing', permission: 'billing.view' },
      { id: 'help', label: 'Help', onSelect: () => undefined },
    ]
    expectTypeOf(userMenuEntries(ok, undefined)).toEqualTypeOf<UserMenuEntry[]>()
    // @ts-expect-error: the label is plain text, not markup
    const markup: UserMenuItem = { id: 'x', label: 1, to: '/x' }
    // @ts-expect-error: an unknown key (no `href` escape hatch)
    const href: UserMenuItem = { id: 'x', label: 'X', href: 'https://x.test' }
    expectTypeOf(markup).toEqualTypeOf(href)
  })

  test('UserMenuEntry is a closed union', () => {
    // @ts-expect-error: a link needs `to`
    const link: UserMenuEntry = { kind: 'link', id: 'a', label: 'A' }
    // @ts-expect-error: a radio item must say whether it is checked
    const radio: UserMenuEntry = { kind: 'radio', id: 'a', label: 'A', onSelect: () => undefined }
    expectTypeOf(link).toEqualTypeOf(radio)
  })

  test('the account client returns typed shapes; features are booleans or null', () => {
    expectTypeOf(account.features).returns.resolves.toEqualTypeOf<AccountFeatures | null>()
    expectTypeOf(account.state).returns.resolves.toEqualTypeOf<AccountState | null>()
    expectTypeOf(account.revokeOtherSessions).returns.resolves.toBeNumber()
    expectTypeOf(account.changePassword).parameter(0).toEqualTypeOf<PasswordChange>()
    // @ts-expect-error: the new password is required
    const change: PasswordChange = { current: 'x' }
    expectTypeOf(change).toEqualTypeOf<PasswordChange>()
  })

  test('encodeQr takes a known level and returns a square of booleans', () => {
    expectTypeOf(encodeQr).returns.toHaveProperty('modules')
    expectTypeOf<QrOptions['errorCorrection']>().toEqualTypeOf<'L' | 'M' | 'Q' | 'H' | undefined>()
    // @ts-expect-error: not a QR error-correction level
    const level: QrOptions = { errorCorrection: 'X' }
    expectTypeOf(level).toEqualTypeOf<QrOptions>()
  })
})
