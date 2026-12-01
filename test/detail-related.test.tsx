// @vitest-environment jsdom
// Acceptance 2026-12-01 F-19: detail pages showed no related records. The framework's manifest
// describes foreign keys (belongsTo fields) but no hasMany fields, so the UI derives the inverse:
// a customer's page lists its orders (`filter[customer_id][eq]=12`), and an order's Customer value
// links to the customer's page. Tested on the REAL manifest of the acceptance app.
import type { ResourceDescriptor, ResourceManifest } from '@strutvane/framework/contracts'
import { screen, waitFor, within } from '@testing-library/react'
import { describe, expect, test } from 'vitest'
import { ResourceDetail, relatedLists } from '../src/react/ResourceDetail.tsx'
import { accAppManifest } from './fixtures/acc-app-manifest.ts'
import { customerResource, invoiceResource, manifest } from './fixtures/manifest.ts'
import { StrictApi } from './fixtures/strict-api.ts'
import { renderWithUI } from './helpers.tsx'

const resourceOf = (m: ResourceManifest, path: string): ResourceDescriptor => {
  const r = m.resources.find((x) => x.path === path)
  if (!r) throw new Error(`no ${path}`)
  return r
}
const withResource = (
  m: ResourceManifest,
  path: string,
  change: (r: ResourceDescriptor) => ResourceDescriptor,
): ResourceManifest => ({
  ...m,
  resources: m.resources.map((r) => (r.path === path ? change(r) : r)),
})

const api = () =>
  new StrictApi({
    customers: [
      { id: '12', public_id: 'u-12', name: 'Ada Corp', email: 'ada@example.test' },
      { id: '13', public_id: 'u-13', name: 'Babbage Ltd', email: 'bab@example.test' },
    ],
    orders: [
      { id: '5', customer_id: 12, number: 'A-1', status: 'placed', ordered_on: '2026-11-30' },
      { id: '6', customer_id: 13, number: 'B-1', status: 'draft', ordered_on: '2026-11-30' },
      { id: '7', customer_id: 12, number: 'A-2', status: 'draft', ordered_on: '2026-12-01' },
    ],
    products: [],
    'order-items': [],
    warehouses: [],
  })

describe('relatedLists: explicit hasMany fields plus the inverse of every belongsTo', () => {
  test('real manifest: customers → orders; orders → order items; products → order items', () => {
    const lists = (path: string) =>
      relatedLists(resourceOf(accAppManifest, path), accAppManifest).map(
        (l) => `${l.label}:${l.child.path}.${l.foreignKey}`,
      )
    expect(lists('customers')).toEqual(['Orders:orders.customer_id'])
    expect(lists('orders')).toEqual(['Order items:order-items.order_id'])
    expect(lists('products')).toEqual(['Order items:order-items.product_id'])
    expect(lists('warehouses')).toEqual(['Products:products.warehouse_id'])
    expect(lists('order-items')).toEqual([])
  })

  test('a child the actor may not list, or whose key is not filterable with eq, is left out', () => {
    const noList = withResource(accAppManifest, 'orders', (r) => ({
      ...r,
      capabilities: { ...r.capabilities, list: false },
    }))
    expect(relatedLists(resourceOf(noList, 'customers'), noList)).toEqual([])
    const noEq = withResource(accAppManifest, 'orders', (r) => ({
      ...r,
      fields: r.fields.map((f) => (f.name === 'customer_id' ? { ...f, filterOperators: [] } : f)),
    }))
    expect(relatedLists(resourceOf(noEq, 'customers'), noEq)).toEqual([])
  })

  test('an explicit hasMany and the derived inverse are not listed twice', () => {
    const withHasMany: ResourceDescriptor = {
      ...customerResource,
      fields: [
        ...customerResource.fields,
        {
          name: 'invoices',
          type: 'hasMany',
          label: 'Their invoices',
          required: false,
          nullable: true,
          unique: false,
          readOnly: true,
          writeOnce: false,
          filterOperators: [],
          sortable: false,
          searchable: false,
          relation: { kind: 'hasMany', target: 'Invoice', foreignKey: 'customer' },
        },
      ],
    }
    const lists = relatedLists(withHasMany, { resources: [invoiceResource, withHasMany] })
    expect(lists.map((l) => l.label)).toEqual(['Their invoices'])
    // A hasMany without a foreign key cannot be filtered: skipped (the inverse still shows).
    const noKey: ResourceDescriptor = {
      ...withHasMany,
      fields: withHasMany.fields.map((f) =>
        f.name === 'invoices' ? { ...f, relation: { kind: 'hasMany', target: 'Invoice' } } : f,
      ),
    }
    expect(relatedLists(noKey, manifest).map((l) => l.label)).toEqual(['Invoices'])
  })
})

test('two belongsTo of one child pointing here get distinct labels', () => {
  const orders = resourceOf(accAppManifest, 'orders')
  const twoKeys = withResource(accAppManifest, 'orders', (r) => ({
    ...r,
    fields: [
      ...r.fields,
      {
        ...(orders.fields.find((f) => f.name === 'customer_id') ?? orders.fields[0]),
        name: 'billed_to_id',
        label: 'Billed to',
      } as ResourceDescriptor['fields'][number],
    ],
  }))
  expect(relatedLists(resourceOf(twoKeys, 'customers'), twoKeys).map((l) => l.label)).toEqual([
    'Orders',
    'Orders (Billed to)',
  ])
})

describe('the detail page', () => {
  test('a customer’s page lists only that customer’s orders', async () => {
    const strict = api()
    renderWithUI(
      <ResourceDetail resource={resourceOf(accAppManifest, 'customers')} recordId="12" />,
      { api: strict, manifest: accAppManifest },
    )
    const heading = await screen.findByRole('heading', { name: 'Orders', level: 2 })
    const section = heading.closest('[data-sv-part="related"]')
    if (!(section instanceof HTMLElement)) throw new Error('no related section')
    await waitFor(() => expect(within(section).getByText('A-1')).toBeInTheDocument())
    expect(within(section).getByText('A-2')).toBeInTheDocument()
    expect(within(section).queryByText('B-1')).not.toBeInTheDocument()
    expect(strict.lists.some((l) => l.path === 'orders')).toBe(true)
  })

  test('an order’s Customer links to the customer’s page', async () => {
    renderWithUI(<ResourceDetail resource={resourceOf(accAppManifest, 'orders')} recordId="5" />, {
      api: api(),
      manifest: accAppManifest,
    })
    const link = await screen.findByRole('link', { name: 'Ada Corp' })
    expect(link).toHaveAttribute('href', '/customers/12')
  })

  test('no link when the actor may not view the target resource', async () => {
    const noView = withResource(accAppManifest, 'customers', (r) => ({
      ...r,
      capabilities: { ...r.capabilities, view: false },
    }))
    renderWithUI(<ResourceDetail resource={resourceOf(noView, 'orders')} recordId="5" />, {
      api: api(),
      manifest: noView,
    })
    await waitFor(() => expect(screen.getByText('Ada Corp')).toBeInTheDocument())
    expect(screen.queryByRole('link', { name: 'Ada Corp' })).not.toBeInTheDocument()
  })
})
