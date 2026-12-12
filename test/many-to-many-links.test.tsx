// @vitest-environment jsdom
// RFC-0011 (acceptance H-02): in the admin, a product's tags could be neither seen nor changed.
// The manifest now describes each many-to-many relation per actor; the detail and edit screens list
// the links through the pivot's own API and add / remove them when the manifest allows it. These
// tests run against a fake server that behaves like the framework's pivot API (filters, pages with
// a total, 422 for a duplicate, per-row visibility), through the real manifest parser.
import type {
  ListQuery,
  ListResult,
  Problem,
  QueryFilter,
  ResourceManifest,
} from '@strutvane/framework/contracts'
import { screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { describe, expect, test } from 'vitest'
import { parseManifest } from '../src/core/manifest-client.ts'
import { ApiProblemError } from '../src/core/problems.ts'
import type { ApiRecord, MutationOptions, ResourceApi } from '../src/core/types.ts'
import { ResourceDetail } from '../src/react/ResourceDetail.tsx'
import { ResourceForm } from '../src/react/ResourceForm.tsx'
import { axeViolations, renderWithUI } from './helpers.tsx'

type Row = Record<string, unknown> & { id: string }

/** A field as the framework's manifest describes it. */
const field = (name: string, type: string, extra: Record<string, unknown> = {}) => ({
  name,
  type,
  label: name === 'id' ? 'ID' : name[0]?.toUpperCase() + name.slice(1),
  required: false,
  nullable: false,
  unique: false,
  readOnly: name === 'id',
  writeOnce: false,
  filterOperators: ['eq', 'in'],
  sortable: true,
  searchable: type === 'string',
  ...extra,
})

const ALL = {
  list: true,
  view: true,
  create: true,
  update: true,
  delete: true,
  restore: false,
  export: false,
}

interface ManifestOptions {
  readonly capabilities?: { list: boolean; attach: boolean; detach: boolean }
  readonly maxPerPage?: number
  readonly relations?: unknown
  readonly tagLabel?: string
  readonly tagCapabilities?: Partial<typeof ALL>
}

/** The shop app's manifest as the framework would send it (raw JSON), parsed by the UI. */
function shopManifest(options: ManifestOptions = {}): ResourceManifest {
  const relation = {
    name: 'tags',
    kind: 'manyToMany',
    label: options.tagLabel ?? 'Tags',
    target: 'Tag',
    titleField: 'name',
    pivot: {
      path: 'product-tag',
      foreignKey: 'product_id',
      relatedKey: 'tag_id',
      maxPerPage: options.maxPerPage ?? 100,
      capabilities: options.capabilities ?? { list: true, attach: true, detach: true },
    },
  }
  const raw = {
    manifestVersion: 1,
    app: { name: 'Shop', apiVersion: '1' },
    generatedAt: '2026-12-12T00:00:00.000Z',
    resources: [
      {
        name: 'Product',
        path: 'products',
        label: 'Product',
        pluralLabel: 'Products',
        titleField: 'name',
        fields: [field('id', 'id', { schema: { type: 'integer' } }), field('name', 'string')],
        actions: [],
        capabilities: ALL,
        softDeletes: false,
        tenantScoped: false,
        audited: false,
        ...(options.relations === undefined
          ? { relations: [relation] }
          : options.relations === null
            ? {}
            : { relations: options.relations }),
      },
      {
        name: 'Tag',
        path: 'tags',
        label: 'Tag',
        pluralLabel: 'Tags',
        titleField: 'name',
        fields: [field('id', 'id', { schema: { type: 'integer' } }), field('name', 'string')],
        actions: [],
        capabilities: { ...ALL, ...options.tagCapabilities },
        softDeletes: false,
        tenantScoped: false,
        audited: false,
      },
    ],
  }
  const parsed = parseManifest(raw)
  if (!parsed.ok) throw new Error(parsed.errors.join('; '))
  return parsed.manifest
}

const resourceOf = (m: ResourceManifest, name: string) => {
  const r = m.resources.find((x) => x.name === name)
  if (!r) throw new Error(`no ${name}`)
  return r
}

const problem = (status: number, code: string, issues: Problem['issues'] = []): Problem => ({
  type: 'about:blank',
  title: code,
  status,
  code,
  ...(issues.length > 0 ? { issues } : {}),
})

const DUPLICATE = problem(422, 'validation_failed', [
  {
    path: [],
    field: '',
    code: 'unique_combination',
    message: 'This combination of Product and Tag is already taken.',
    params: { fields: 'product_id, tag_id', attributes: 'Product and Tag' },
  },
])

/** Like the framework's pivot API: filters, numbered pages with a total, duplicates refused. */
class ShopApi implements ResourceApi {
  readonly lists: { path: string; query: ListQuery }[] = []
  readonly writes: {
    method: string
    path: string
    id?: string
    body?: Readonly<Record<string, unknown>>
    key: string | undefined
  }[] = []
  readonly tables: Record<string, Row[]>
  /** Tag ids the actor's row scope hides (the target's API doesn't return them). */
  readonly hiddenTags = new Set<string>()
  private readonly failures: Problem[] = []
  private seq = 100

  constructor(tables: Record<string, Row[]>) {
    this.tables = tables
  }

  failNext(p: Problem): void {
    this.failures.push(p)
  }

  private visible(path: string): Row[] {
    const rows = this.tables[path] ?? []
    return path === 'tags' ? rows.filter((r) => !this.hiddenTags.has(r.id)) : rows
  }

  async list(path: string, query: ListQuery): Promise<ListResult<ApiRecord>> {
    this.lists.push({ path, query })
    let rows = this.visible(path)
    if (query.filter) rows = rows.filter((row) => matches(query.filter as QueryFilter, row))
    if (query.search) {
      const needle = query.search.toLowerCase()
      rows = rows.filter((r) =>
        String(r['name'] ?? '')
          .toLowerCase()
          .includes(needle),
      )
    }
    const size = query.page?.size ?? 25
    if (size > 100) throw new ApiProblemError(problem(422, 'validation_failed'))
    const number = query.page?.kind === 'offset' ? query.page.number : 1
    const data = rows.slice((number - 1) * size, number * size)
    return {
      data,
      meta: {
        page: { size, number, hasMore: number * size < rows.length, total: rows.length },
      },
    }
  }

  async get(path: string, id: string): Promise<ApiRecord> {
    const row = this.visible(path).find((r) => r.id === id)
    if (!row) throw new ApiProblemError(problem(404, 'not_found'))
    return row
  }

  async create(
    path: string,
    values: Readonly<Record<string, unknown>>,
    options?: MutationOptions,
  ): Promise<ApiRecord> {
    this.writes.push({ method: 'POST', path, body: values, key: options?.idempotencyKey })
    const failure = this.failures.shift()
    if (failure) throw new ApiProblemError(failure)
    const table = this.tables[path] ?? []
    if (
      path === 'product-tag' &&
      table.some(
        (r) =>
          String(r['product_id']) === String(values['product_id']) &&
          String(r['tag_id']) === String(values['tag_id']),
      )
    )
      throw new ApiProblemError(DUPLICATE)
    const row: Row = { id: String(++this.seq), ...values }
    table.push(row)
    this.tables[path] = table
    return row
  }

  async update(): Promise<ApiRecord> {
    throw new Error('not used')
  }

  async delete(path: string, id: string, options?: MutationOptions): Promise<void> {
    this.writes.push({ method: 'DELETE', path, id, key: options?.idempotencyKey })
    const failure = this.failures.shift()
    if (failure) throw new ApiProblemError(failure)
    const table = this.tables[path] ?? []
    const index = table.findIndex((r) => r.id === id)
    if (index < 0) throw new ApiProblemError(problem(404, 'not_found'))
    table.splice(index, 1)
  }

  /** The pivot list requests the screen made. */
  pivotLists(): ListQuery[] {
    return this.lists.filter((l) => l.path === 'product-tag').map((l) => l.query)
  }
}

function matches(filter: QueryFilter, row: Row): boolean {
  if (filter.op === 'eq' && 'value' in filter)
    return String(row[filter.field]) === String(filter.value)
  if (filter.op === 'in' && 'values' in filter)
    return filter.values.map(String).includes(String(row[filter.field]))
  if (filter.op === 'and' && 'filters' in filter)
    return filter.filters.every((f) => matches(f, row))
  return false
}

function shopApi(): ShopApi {
  return new ShopApi({
    products: [
      { id: '1', name: 'Widget' },
      { id: '2', name: 'Gadget' },
    ],
    tags: [
      { id: '1', name: 'red' },
      { id: '2', name: 'blue' },
      { id: '3', name: 'sale' },
      { id: '4', name: 'secret' },
    ],
    'product-tag': [
      { id: '11', product_id: 1, tag_id: 1 },
      { id: '12', product_id: 1, tag_id: 2 },
      { id: '13', product_id: 2, tag_id: 3 },
    ],
  })
}

function renderDetail(api: ShopApi, manifest = shopManifest()) {
  return renderWithUI(<ResourceDetail resource={resourceOf(manifest, 'Product')} recordId="1" />, {
    api,
    manifest,
  })
}

const section = async () => {
  const heading = await screen.findByRole('heading', { name: 'Tags', level: 2 })
  const root = heading.closest('[data-sv-part="links"]')
  if (!(root instanceof HTMLElement)) throw new Error('no links section')
  return within(root)
}

describe('listing links', () => {
  test('the linked records by title, with a count, a link to each, through the pivot API', async () => {
    const api = shopApi()
    renderDetail(api)
    const links = await section()
    expect(await links.findByText('red')).toBeInTheDocument()
    expect(links.getByText('blue')).toBeInTheDocument()
    expect(links.queryByText('sale', { selector: 'li span' })).not.toBeInTheDocument() // another product's link
    expect(links.getByText('2 links')).toBeInTheDocument()
    expect(links.getByText('red').closest('a')).toHaveAttribute('href', '/tags/1')
    expect(links.getByText(/saves it at once/)).toBeInTheDocument()
    // The pivot list, filtered on THIS record's key (an integer id goes as a number).
    expect(api.pivotLists()[0]).toEqual({
      filter: { op: 'eq', field: 'product_id', value: 1 },
      page: { kind: 'offset', size: 25, number: 1 },
    })
    // Titles come from the target's own list API, batched by id.
    expect(api.lists.some((l) => l.path === 'tags' && l.query.filter?.op === 'in')).toBe(true)
  })

  test('a linked record the actor cannot see is "hidden record": never dropped, never fetched another way', async () => {
    const api = shopApi()
    api.hiddenTags.add('2')
    renderDetail(api)
    const links = await section()
    expect(await links.findByText('red')).toBeInTheDocument()
    const hidden = await links.findByText('hidden record')
    expect(hidden.closest('a')).toBeNull()
    expect(links.getByText('2 links')).toBeInTheDocument()
  })

  test('pages never exceed pivot.maxPerPage, and "Show more" reaches every link', async () => {
    const api = shopApi()
    api.tables['product-tag']?.push({ id: '14', product_id: 1, tag_id: 3 })
    const user = userEvent.setup()
    renderDetail(api, shopManifest({ maxPerPage: 2 }))
    const links = await section()
    expect(await links.findByText('blue')).toBeInTheDocument()
    expect(links.queryByText('sale')).not.toBeInTheDocument()
    expect(links.getByText('3 links')).toBeInTheDocument()
    await user.click(links.getByRole('button', { name: 'Show more' }))
    expect(await links.findByText('sale', { selector: 'li span' })).toBeInTheDocument()
    expect(links.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument()
    for (const q of api.pivotLists()) expect(q.page?.size).toBeLessThanOrEqual(2)
    // The picker's own pages respect the same cap.
    for (const l of api.lists.filter((x) => x.path === 'tags'))
      expect(l.query.page?.size).toBeLessThanOrEqual(2)
  })

  test('no links: an empty state, not a blank', async () => {
    const api = shopApi()
    api.tables['product-tag'] = []
    renderDetail(api)
    expect(await (await section()).findByText('No tags linked yet.')).toBeInTheDocument()
  })

  test('a failed list says so in the section', async () => {
    const api = shopApi()
    api.list = async (path, query) => {
      if (path === 'product-tag') throw new ApiProblemError(problem(403, 'forbidden'))
      return ShopApi.prototype.list.call(api, path, query)
    }
    renderDetail(api)
    expect(await (await section()).findByText(/Could not load Tags/)).toBeInTheDocument()
  })
})

describe('deny by default: only what the manifest describes', () => {
  test('a framework without RFC-0011 (no `relations`): the detail page is as before', async () => {
    const api = shopApi()
    renderDetail(api, shopManifest({ relations: null }))
    expect(await screen.findByRole('heading', { name: 'Widget' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Tags' })).not.toBeInTheDocument()
    expect(api.pivotLists()).toEqual([])
  })

  test('no `list` capability, or a target outside this actor’s manifest: no section, no request', async () => {
    const api = shopApi()
    renderDetail(api, shopManifest({ capabilities: { list: false, attach: true, detach: true } }))
    expect(await screen.findByRole('heading', { name: 'Widget' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Tags' })).not.toBeInTheDocument()
    const m = shopManifest()
    const withoutTag = { ...m, resources: m.resources.filter((r) => r.name !== 'Tag') }
    renderDetail(api, withoutTag)
    await waitFor(() => expect(screen.getAllByRole('heading', { name: 'Widget' })).toHaveLength(2))
    expect(screen.queryByRole('heading', { name: 'Tags' })).not.toBeInTheDocument()
    expect(api.pivotLists()).toEqual([])
  })

  test('a malformed relation is dropped, the screen still works', async () => {
    const api = shopApi()
    renderDetail(api, shopManifest({ relations: [{ kind: 'manyToMany', name: '../x' }] }))
    expect(await screen.findByRole('heading', { name: 'Widget' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Tags' })).not.toBeInTheDocument()
  })

  test('list only: no picker, no Remove, no "saves at once" note', async () => {
    const api = shopApi()
    renderDetail(api, shopManifest({ capabilities: { list: true, attach: false, detach: false } }))
    const links = await section()
    expect(await links.findByText('red')).toBeInTheDocument()
    expect(links.queryByRole('button', { name: /Remove/ })).not.toBeInTheDocument()
    expect(links.queryByRole('button', { name: 'Add link' })).not.toBeInTheDocument()
    expect(links.queryByText(/saves it at once/)).not.toBeInTheDocument()
  })

  test('attach needs the target’s own `list` too (the picker reads the target’s list API)', async () => {
    const api = shopApi()
    renderDetail(api, shopManifest({ tagCapabilities: { list: false, view: false } }))
    const links = await section()
    expect(await links.findByText('red')).toBeInTheDocument()
    expect(links.queryByRole('button', { name: 'Add link' })).not.toBeInTheDocument()
    // No view on the target: titles without links.
    expect(links.getByText('red').closest('a')).toBeNull()
  })
})

describe('adding a link', () => {
  test('pick a record, Add: POST to the pivot with both keys as numbers, then the list reloads', async () => {
    const api = shopApi()
    const user = userEvent.setup()
    renderDetail(api)
    const links = await section()
    await links.findByText('red')
    const picker = links.getByRole('combobox', { name: 'Record to link to Tags' })
    // Already-linked records are not offered.
    await waitFor(() =>
      expect(within(picker).getByRole('option', { name: 'sale' })).toBeInTheDocument(),
    )
    expect(within(picker).queryByRole('option', { name: 'red' })).not.toBeInTheDocument()
    expect(links.getByRole('button', { name: 'Add link' })).toBeDisabled()
    await user.selectOptions(picker, 'sale')
    await user.click(links.getByRole('button', { name: 'Add link' }))
    await waitFor(() => expect(links.getByText('3 links')).toBeInTheDocument())
    expect(api.writes).toEqual([
      {
        method: 'POST',
        path: 'product-tag',
        body: { product_id: 1, tag_id: 3 },
        key: expect.any(String),
      },
    ])
    expect(links.getByText('sale', { selector: 'li span' })).toBeInTheDocument()
  })

  test('a duplicate (422 unique_combination, the server is the authority) is a clear message', async () => {
    const api = shopApi()
    const user = userEvent.setup()
    renderDetail(api)
    const links = await section()
    await links.findByText('red')
    await waitFor(() => expect(links.getByRole('option', { name: 'sale' })).toBeInTheDocument())
    // Someone else links it first: the picker still offers it, the server refuses.
    api.tables['product-tag']?.push({ id: '20', product_id: 1, tag_id: 3 })
    const before = api.pivotLists().length
    await user.selectOptions(links.getByRole('combobox', { name: /Record to link/ }), 'sale')
    await user.click(links.getByRole('button', { name: 'Add link' }))
    expect(await links.findByRole('alert')).toHaveTextContent(
      'Could not add the link. This record is already linked.',
    )
    // The list reloads, so the screen matches the server.
    await waitFor(() => expect(api.pivotLists().length).toBeGreaterThan(before))
    expect(await links.findByText('3 links')).toBeInTheDocument()
  })

  test.each([
    [problem(403, 'forbidden'), 'You do not have permission to change these links.'],
    [
      problem(422, 'validation_failed', [
        { path: ['tag_id'], field: 'tag_id', code: 'not_found', message: 'Not found.' },
      ]),
      'The chosen record no longer exists, or you cannot see it.',
    ],
    [problem(409, 'conflict'), 'This record is already linked.'],
  ])('%#: the refusal is mapped by its stable code', async (failure, text) => {
    const api = shopApi()
    const user = userEvent.setup()
    renderDetail(api)
    const links = await section()
    await links.findByText('red')
    await waitFor(() => expect(links.getByRole('option', { name: 'sale' })).toBeInTheDocument())
    api.failNext(failure)
    await user.selectOptions(links.getByRole('combobox', { name: /Record to link/ }), 'sale')
    await user.click(links.getByRole('button', { name: 'Add link' }))
    expect(await links.findByRole('alert')).toHaveTextContent(text)
    expect(links.getByText('2 links')).toBeInTheDocument()
  })

  test('an unknown outcome (offline) keeps the idempotency key for the retry; a refusal does not', async () => {
    const api = shopApi()
    const user = userEvent.setup()
    renderDetail(api)
    const links = await section()
    await links.findByText('red')
    await waitFor(() => expect(links.getByRole('option', { name: 'sale' })).toBeInTheDocument())
    api.failNext({ ...problem(0, 'network_error') })
    const picker = links.getByRole('combobox', { name: /Record to link/ })
    await user.selectOptions(picker, 'sale')
    await user.click(links.getByRole('button', { name: 'Add link' }))
    await links.findByRole('alert')
    await user.click(links.getByRole('button', { name: 'Add link' }))
    await waitFor(() => expect(links.getByText('3 links')).toBeInTheDocument())
    const [first, second] = api.writes
    expect(first?.key).toBeDefined()
    expect(second?.key).toBe(first?.key)
  })

  test('search goes to the target’s list API', async () => {
    const api = shopApi()
    const user = userEvent.setup()
    renderDetail(api)
    const links = await section()
    await links.findByText('red')
    await user.type(links.getByRole('searchbox', { name: 'Search Tags to link' }), 'sa')
    await waitFor(() =>
      expect(api.lists.some((l) => l.path === 'tags' && l.query.search === 'sa')).toBe(true),
    )
    await waitFor(() =>
      expect(links.queryByRole('option', { name: 'secret' })).not.toBeInTheDocument(),
    )
    expect(links.getByRole('option', { name: 'sale' })).toBeInTheDocument()
  })
})

describe('removing a link', () => {
  test('Remove asks first (Cancel focused), then DELETEs the pivot row by its id', async () => {
    const api = shopApi()
    const user = userEvent.setup()
    renderDetail(api)
    const links = await section()
    await links.findByText('red')
    await user.click(links.getByRole('button', { name: 'Remove red from Tags' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Remove red from Tags?' })
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus()
    expect(api.writes).toEqual([])
    await user.click(within(dialog).getByRole('button', { name: 'Remove link' }))
    await waitFor(() =>
      expect(links.queryByText('red', { selector: 'li span' })).not.toBeInTheDocument(),
    )
    expect(api.writes).toEqual([
      { method: 'DELETE', path: 'product-tag', id: '11', key: expect.any(String) },
    ])
    expect(links.getByText('1 link')).toBeInTheDocument()
    // The tag itself still exists: only the link went.
    expect(api.tables['tags']?.some((t) => t.id === '1')).toBe(true)
  })

  test('Cancel sends nothing', async () => {
    const api = shopApi()
    const user = userEvent.setup()
    renderDetail(api)
    const links = await section()
    await links.findByText('red')
    await user.click(links.getByRole('button', { name: 'Remove red from Tags' }))
    await user.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(api.writes).toEqual([])
  })

  test.each([
    [problem(404, 'not_found'), 'Could not remove the link. This link was already removed.'],
    [
      problem(403, 'forbidden'),
      'Could not remove the link. You do not have permission to change these links.',
    ],
  ])('%#: refusals show in the section, then the list reloads', async (failure, text) => {
    const api = shopApi()
    const user = userEvent.setup()
    renderDetail(api)
    const links = await section()
    await links.findByText('red')
    api.failNext(failure)
    const before = api.pivotLists().length
    await user.click(links.getByRole('button', { name: 'Remove red from Tags' }))
    await user.click(await screen.findByRole('button', { name: 'Remove link' }))
    expect(await links.findByRole('alert')).toHaveTextContent(text)
    await waitFor(() => expect(api.pivotLists().length).toBeGreaterThan(before))
  })
})

describe('safety and screens', () => {
  test('server text is rendered as text, never as HTML', async () => {
    const api = shopApi()
    const evil = '<img src=x onerror="window.pwned=1">'
    const tag = api.tables['tags']?.find((t) => t.id === '1')
    if (tag) tag['name'] = evil
    const { container } = renderDetail(api, shopManifest({ tagLabel: '<b>Tags</b>' }))
    const heading = await screen.findByRole('heading', { name: '<b>Tags</b>', level: 2 })
    expect(heading.textContent).toBe('<b>Tags</b>')
    expect(await screen.findByText(evil)).toBeInTheDocument()
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('b')).toBeNull()
  })

  test('the edit screen shows the links (outside the form); the create screen does not', async () => {
    const api = shopApi()
    const manifest = shopManifest()
    const products = resourceOf(manifest, 'Product')
    const edit = renderWithUI(<ResourceForm resource={products} recordId="1" />, { api, manifest })
    const links = await section()
    expect(await links.findByText('red')).toBeInTheDocument()
    const form = edit.container.querySelector('form')
    expect(form?.contains(screen.getByRole('heading', { name: 'Tags', level: 2 }))).toBe(false)
    edit.unmount()
    renderWithUI(<ResourceForm resource={products} />, { api, manifest })
    expect(await screen.findByRole('button', { name: /Create product/i })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Tags' })).not.toBeInTheDocument()
  })

  test('no accessibility violations on a detail page with links', async () => {
    const api = shopApi()
    api.hiddenTags.add('2')
    const { container } = renderDetail(api)
    await (await section()).findByText('red')
    await (await section()).findByText('hidden record')
    expect(await axeViolations(container)).toEqual([])
  })
})

describe('on the wire: exactly the requests RFC-0011 §3 names (real HTTP client)', () => {
  test('list, title lookup, attach and detach URLs, bodies and headers', async () => {
    const { createHttpClient } = await import('../src/core/http-client.ts')
    const server = shopApi()
    const calls: { method: string; url: string; body: string | undefined; headers: Headers }[] = []
    const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = new URL(String(input))
      const method = init?.method ?? 'GET'
      const body = typeof init?.body === 'string' ? init.body : undefined
      calls.push({
        method,
        url: `${url.pathname}${url.search}`,
        body,
        headers: new Headers(init?.headers),
      })
      const path = url.pathname.replace(/^\/api\//, '')
      const [resourcePath = '', id] = path.split('/')
      const json = (status: number, value: unknown) =>
        new Response(status === 204 ? null : JSON.stringify(value), {
          status,
          headers: { 'content-type': 'application/json' },
        })
      if (method === 'DELETE') {
        await server.delete(resourcePath, id ?? '')
        return json(204, undefined)
      }
      if (method === 'POST') {
        const row = await server.create(
          resourcePath,
          JSON.parse(body ?? '{}') as Record<string, unknown>,
        )
        return json(201, { data: row })
      }
      if (id !== undefined) return json(200, { data: await server.get(resourcePath, id) })
      const params = url.searchParams
      const filter: QueryFilter[] = []
      for (const key of new Set(params.keys())) {
        // Repeated keys carry the values of `in` (the framework's list-query format).
        const m = /^filter\[(\w+)\]\[(eq|in)\]$/.exec(key)
        const values = params.getAll(key)
        if (m?.[2] === 'eq') filter.push({ op: 'eq', field: m[1] ?? '', value: values[0] ?? '' })
        if (m?.[2] === 'in') filter.push({ op: 'in', field: m[1] ?? '', values })
      }
      const result = await server.list(resourcePath, {
        ...(filter.length > 0 ? { filter: { op: 'and', filters: filter } } : {}),
        ...(params.get('search') ? { search: params.get('search') ?? '' } : {}),
        page: {
          kind: 'offset',
          size: Number(params.get('page[size]') ?? 25),
          number: Number(params.get('page[number]') ?? 1),
        },
      })
      return json(200, result)
    }
    const api = createHttpClient({ baseUrl: 'https://shop.test/api', fetch, xsrf: false })
    const user = userEvent.setup()
    const manifest = shopManifest()
    renderWithUI(<ResourceDetail resource={resourceOf(manifest, 'Product')} recordId="1" />, {
      api,
      manifest,
    })
    const links = await section()
    expect(await links.findByText('red')).toBeInTheDocument()
    const gets = calls.filter((c) => c.method === 'GET').map((c) => decodeURIComponent(c.url))
    expect(gets).toContain(
      '/api/product-tag?filter[product_id][eq]=1&page[size]=25&page[number]=1&page[total]=true',
    )
    expect(gets.some((u) => u.startsWith('/api/tags?filter[id][in]=1&filter[id][in]=2&'))).toBe(
      true,
    )
    // Never through ?include= (the per-parent cap would cut a long list).
    expect(gets.some((u) => u.includes('include='))).toBe(false)

    await waitFor(() => expect(links.getByRole('option', { name: 'sale' })).toBeInTheDocument())
    await user.selectOptions(links.getByRole('combobox', { name: /Record to link/ }), 'sale')
    await user.click(links.getByRole('button', { name: 'Add link' }))
    await waitFor(() => expect(links.getByText('3 links')).toBeInTheDocument())
    const post = calls.find((c) => c.method === 'POST')
    expect(post?.url).toBe('/api/product-tag')
    expect(post?.body).toBe('{"product_id":1,"tag_id":3}')
    expect(post?.headers.get('idempotency-key')).toBeTruthy()

    await user.click(links.getByRole('button', { name: 'Remove red from Tags' }))
    await user.click(await screen.findByRole('button', { name: 'Remove link' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE')).toBe(true))
    const del = calls.find((c) => c.method === 'DELETE')
    expect(del?.url).toBe('/api/product-tag/11')
    expect(del?.headers.get('idempotency-key')).toBeTruthy()
  })
})
