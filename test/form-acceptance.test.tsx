// @vitest-environment jsdom
// The acceptance run of 2026-12-01 (an app from `npm create strutvane@latest`, ui 0.2.0-next.2,
// framework 0.2.0-next.4), replayed against the REAL manifest that app serves and an API that
// validates writes like the framework does (`StrictApi`, from the app's real column metadata):
// - F-03: the relation select sent `"customer_id":"12"` → 422; nothing with a belongsTo could be
//   created or edited from the UI.
// - F-04: empty optional inputs were sent as `null` for NOT NULL columns with a default (`stock`,
//   `lifetime_cents`, an enum left on "Select…") → 422.
// - F-08: the create form ignored column defaults (needs `schema.default` in the manifest).
import type { FieldDescriptor, ResourceManifest } from '@strutvane/framework/contracts'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'
import { ResourceForm } from '../src/react/ResourceForm.tsx'
import { accAppManifest } from './fixtures/acc-app-manifest.ts'
import { accAppTables } from './fixtures/acc-app-resources.ts'
import { StrictApi } from './fixtures/strict-api.ts'
import { renderWithUI } from './helpers.tsx'

const customers = [
  { id: '12', public_id: 'u-12', name: 'Ada Corp', email: 'ada@example.test', is_active: true },
  { id: '13', public_id: 'u-13', name: 'Babbage Ltd', email: 'bab@example.test', is_active: true },
]
const order = {
  id: '5',
  customer_id: 12,
  number: 'A-1',
  status: 'placed',
  total: '10.00',
  ordered_on: '2026-11-30',
  shipped_at: null,
  notes: 'Leave at the door',
  created_at: '2026-11-30T09:00:00.000Z',
  updated_at: '2026-11-30T09:00:00.000Z',
  deleted_at: null,
  owner_id: 7,
}
const product = {
  id: '3',
  name: 'Blue widget',
  slug: 'blue-widget',
  sku: 'BW-1',
  price: '9.99',
  stock: 4,
  active: true,
  description: 'Blue',
  published_at: null,
  attributes: null,
  warehouse_id: null,
  created_at: '2026-11-30T09:00:00.000Z',
  updated_at: '2026-11-30T09:00:00.000Z',
  deleted_at: null,
}

const seeded = () =>
  new StrictApi({ customers, orders: [order], products: [product], warehouses: [] })

const resourceOf = (manifest: ResourceManifest, path: string) => {
  const r = manifest.resources.find((x) => x.path === path)
  if (!r) throw new Error(`no ${path}`)
  return r
}

/** The manifest the framework SHOULD send: the same, plus resources.json defaults as `schema.default`. */
function withDefaults(manifest: ResourceManifest): ResourceManifest {
  return {
    ...manifest,
    resources: manifest.resources.map((r) => {
      const table = accAppTables.find((t) => t.route === r.path)
      return {
        ...r,
        fields: r.fields.map((f): FieldDescriptor => {
          const column = table?.fields.find((c) => c.name === f.name)
          if (!column || !Object.hasOwn(column, 'default')) return f
          return { ...f, schema: { ...f.schema, default: column.default } }
        }),
      }
    }),
  }
}

function renderForm(
  path: string,
  opts: { recordId?: string; manifest?: ResourceManifest; api?: StrictApi } = {},
) {
  const manifest = opts.manifest ?? accAppManifest
  const api = opts.api ?? seeded()
  const onSaved = vi.fn()
  renderWithUI(
    <ResourceForm
      resource={resourceOf(manifest, path)}
      onSaved={onSaved}
      {...(opts.recordId === undefined ? {} : { recordId: opts.recordId })}
    />,
    { api, manifest },
  )
  return { api, onSaved, user: userEvent.setup() }
}

const control = (label: RegExp) => screen.getByRole('combobox', { name: label })

async function pickCustomer(user: ReturnType<typeof userEvent.setup>, name: string) {
  await waitFor(() => expect(screen.getByRole('option', { name })).toBeInTheDocument())
  await user.selectOptions(control(/^Customer/), name)
}

describe('F-03: a belongsTo can be created and edited (foreign keys are numbers)', () => {
  test('create an order through the relation picker → 201, customer_id sent as 12', async () => {
    const { api, onSaved, user } = renderForm('orders')
    await pickCustomer(user, 'Ada Corp')
    await user.type(screen.getByLabelText(/^Number/), 'A-2')
    await user.type(screen.getByLabelText(/^Ordered on/), '2026-12-01')
    await user.click(screen.getByRole('button', { name: /^Create/ }))
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    expect(api.writes).toHaveLength(1)
    expect(api.writes[0]?.status).toBe(201)
    expect(api.writes[0]?.body).toEqual({
      customer_id: 12,
      number: 'A-2',
      ordered_on: '2026-12-01',
    })
  })

  test('edit: changing the customer sends 13 (a number); other fields are not sent', async () => {
    const { api, onSaved, user } = renderForm('orders', { recordId: '5' })
    await pickCustomer(user, 'Babbage Ltd')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    expect(api.writes[0]).toMatchObject({
      method: 'update',
      status: 200,
      body: { customer_id: 13 },
    })
  })

  test('edit: the stored 12 shown by the select as "12" is not a change', async () => {
    const { api, onSaved, user } = renderForm('orders', { recordId: '5' })
    await waitFor(() => expect(control(/^Customer/)).toHaveDisplayValue('Ada Corp'))
    await user.clear(screen.getByLabelText(/^Number/))
    await user.type(screen.getByLabelText(/^Number/), 'A-1b')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    expect(api.writes[0]?.body).toEqual({ number: 'A-1b' })
  })
})

describe('F-04: empty optional fields are omitted on create, never null for NOT NULL', () => {
  test('a product with Stock and Price empty → 201, the column defaults apply', async () => {
    const { api, onSaved, user } = renderForm('products')
    await user.type(screen.getByLabelText(/^Name/), 'Red widget')
    await user.type(screen.getByLabelText(/^Sku/), 'RW-1')
    await user.click(screen.getByRole('button', { name: /^Create/ }))
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    const write = api.writes[0]
    expect(write?.status).toBe(201)
    expect(write?.body).not.toHaveProperty('stock')
    expect(write?.body).not.toHaveProperty('price')
    expect(write?.body).not.toHaveProperty('warehouse_id')
    expect(api.rows('products').at(-1)).toMatchObject({ stock: 0, price: 0 })
  })

  test('typing then deleting a number still omits it (the draft is empty again)', async () => {
    const { api, onSaved, user } = renderForm('products')
    await user.type(screen.getByLabelText(/^Name/), 'Red widget')
    await user.type(screen.getByLabelText(/^Sku/), 'RW-1')
    await user.type(screen.getByLabelText(/^Stock/), '5')
    await user.clear(screen.getByLabelText(/^Stock/))
    await user.click(screen.getByRole('button', { name: /^Create/ }))
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    expect(api.writes[0]?.body).not.toHaveProperty('stock')
  })

  test('a customer with Lifetime cents, Loyalty points, Tier and Rating empty → 201', async () => {
    const { api, onSaved, user } = renderForm('customers')
    await user.type(screen.getByLabelText(/^Public/), 'u-99')
    await user.type(screen.getByLabelText(/^Name/), 'Grace')
    await user.type(screen.getByLabelText(/^Email/), 'grace@example.test')
    await user.click(screen.getByRole('button', { name: /^Create/ }))
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    expect(api.writes[0]?.status).toBe(201)
    expect(Object.keys(api.writes[0]?.body ?? {}).sort()).toEqual([
      'email',
      'is_active',
      'name',
      'public_id',
    ])
  })

  test('an order whose Status stays on "Select…" → status omitted, default draft stored', async () => {
    const { api, onSaved, user } = renderForm('orders')
    await pickCustomer(user, 'Ada Corp')
    await user.type(screen.getByLabelText(/^Number/), 'A-3')
    await user.type(screen.getByLabelText(/^Ordered on/), '2026-12-01')
    expect(control(/^Status/)).toHaveDisplayValue('Select…')
    await user.click(screen.getByRole('button', { name: /^Create/ }))
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    expect(api.writes[0]?.body).not.toHaveProperty('status')
    expect(api.rows('orders').at(-1)).toMatchObject({ status: 'draft', customer_id: 12 })
  })

  test('edit: clearing a NOT NULL field is caught before sending ("required")', async () => {
    const { api, user } = renderForm('products', { recordId: '3' })
    const stock = await screen.findByLabelText(/^Stock/)
    await waitFor(() => expect(stock).toHaveValue('4'))
    await user.clear(stock)
    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() =>
      expect(screen.getByLabelText(/^Stock/)).toHaveAttribute('aria-invalid', 'true'),
    )
    expect(screen.getByText(/Stock is required/i)).toBeInTheDocument()
    expect(api.writes).toHaveLength(0)
  })

  test('edit: a NOT NULL value the record lacks does not block saving other fields', async () => {
    const { stock: _hidden, ...withoutStock } = product
    const api = new StrictApi({ products: [withoutStock] })
    const { onSaved, user } = renderForm('products', { recordId: '3', api })
    const name = await screen.findByLabelText(/^Name/)
    await waitFor(() => expect(name).toHaveValue('Blue widget'))
    await user.type(name, ' XL')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    expect(api.writes[0]).toMatchObject({ status: 200, body: { name: 'Blue widget XL' } })
  })

  test('edit: clearing a nullable field sends null → 200', async () => {
    const { api, onSaved, user } = renderForm('products', { recordId: '3' })
    const description = await screen.findByLabelText(/^Description/)
    await waitFor(() => expect(description).toHaveValue('Blue'))
    await user.clear(description)
    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    expect(api.writes[0]).toMatchObject({ status: 200, body: { description: null } })
  })
})

describe('every other kind reaches the API in its format', () => {
  test('datetime-local → UTC instant, JSON text → object, decimal text kept exact', async () => {
    const { api, onSaved, user } = renderForm('products')
    await user.type(screen.getByLabelText(/^Name/), 'Green widget')
    await user.type(screen.getByLabelText(/^Sku/), 'GW-1')
    await user.type(screen.getByLabelText(/^Price/), '1250.50')
    fireEvent.change(screen.getByLabelText(/^Published at/), {
      target: { value: '2026-12-01T10:30' },
    })
    fireEvent.change(screen.getByLabelText(/^Attributes/), { target: { value: '{"size":"L"}' } })
    await user.click(screen.getByRole('button', { name: /^Create/ }))
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    expect(api.writes[0]?.status).toBe(201)
    expect(api.writes[0]?.body).toMatchObject({
      published_at: new Date('2026-12-01T10:30').toISOString(),
      attributes: { size: 'L' },
    })
    expect(api.writes[0]?.body['price']).toBe(1250.5)
  })
})

describe('F-08: the create form starts from the column defaults', () => {
  test('with defaults in the manifest: Is active checked, Tier bronze, Loyalty points 0', async () => {
    const { api, onSaved, user } = renderForm('customers', {
      manifest: withDefaults(accAppManifest),
    })
    expect(screen.getByRole('checkbox', { name: /^Is active/ })).toBeChecked()
    expect(control(/^Tier/)).toHaveDisplayValue('bronze')
    expect(screen.getByLabelText(/^Loyalty points/)).toHaveValue('0')
    await user.type(screen.getByLabelText(/^Public/), 'u-98')
    await user.type(screen.getByLabelText(/^Name/), 'Linus')
    await user.type(screen.getByLabelText(/^Email/), 'linus@example.test')
    await user.click(screen.getByRole('button', { name: /^Create/ }))
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    expect(api.writes[0]?.status).toBe(201)
    expect(api.rows('customers').at(-1)).toMatchObject({ is_active: true, tier: 'bronze' })
  })

  test('with defaults: an order starts on draft, and a product as active', async () => {
    renderForm('orders', { manifest: withDefaults(accAppManifest) })
    expect(control(/^Status/)).toHaveDisplayValue('draft')
    renderForm('products', { manifest: withDefaults(accAppManifest) })
    expect(screen.getByRole('checkbox', { name: /^Active/ })).toBeChecked()
    expect(screen.getByLabelText(/^Stock/)).toHaveValue('0')
  })

  test('without defaults (framework 0.2.0-next.4): what you see is what is saved', async () => {
    const { api, onSaved, user } = renderForm('customers')
    expect(screen.getByRole('checkbox', { name: /^Is active/ })).not.toBeChecked()
    await user.type(screen.getByLabelText(/^Public/), 'u-97')
    await user.type(screen.getByLabelText(/^Name/), 'Edsger')
    await user.type(screen.getByLabelText(/^Email/), 'edsger@example.test')
    await user.click(screen.getByRole('button', { name: /^Create/ }))
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    expect(api.writes[0]?.body['is_active']).toBe(false)
  })

  test('defaults never replace a record’s own values in the edit form', async () => {
    renderForm('products', { recordId: '3', manifest: withDefaults(accAppManifest) })
    await waitFor(() => expect(screen.getByLabelText(/^Stock/)).toHaveValue('4'))
  })
})
