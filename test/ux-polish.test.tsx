// @vitest-environment jsdom
// UX study 2027-01-01 (a fresh app from npm, used as a clinic/office admin would): the fixes that
// change no public API.
// 1. Related lists keep their parent scope (no removable "Customer is 3" chip).
// 2. The list's title cell is a real link to the record (new tab, copy link, Tab key).
// 3. Each page names the browser tab, never with a record's title.
// 4. The filter value box fits the field (Yes/No, enum values, date and date-time pickers) and the
//    form doesn't start on the record id.
// 5. Numbers typed with thousands grouping are read correctly (`1,250.50`; `1.250` in German).
import type { FieldDescriptor, ResourceDescriptor } from '@strutvane/framework/contracts'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { documentTitleFor } from '../src/react/document-title.ts'
import { defaultFilterField, FilterBar, filterValueKind } from '../src/react/FilterBar.tsx'
import { ResourceDetail } from '../src/react/ResourceDetail.tsx'
import { ResourceForm } from '../src/react/ResourceForm.tsx'
import { ResourceList } from '../src/react/ResourceList.tsx'
import { Router } from '../src/react/router.tsx'
import { numericText, parseTypedNumber, withoutGrouping } from '../src/react/widgets.tsx'
import type { FakeApi } from './fixtures/fake-api.ts'
import { invoiceResource } from './fixtures/manifest.ts'
import { renderWithUI, seededApi } from './helpers.tsx'

const lastQuery = (api: FakeApi) => api.requests.filter((r) => r.path === 'invoices').at(-1)?.query
const headerTexts = () =>
  within(screen.getByRole('table'))
    .getAllByRole('columnheader')
    .map((h) => h.textContent?.replace(/[▲▼]/g, '').trim())
const filterFieldOptions = () =>
  within(screen.getByLabelText('Filter field'))
    .getAllByRole('option')
    .map((o) => o.textContent)

const BASE_TITLE = 'Northwind'
beforeEach(() => {
  document.title = BASE_TITLE
  window.history.replaceState(null, '', '/')
})
afterEach(() => {
  document.title = ''
})

describe('related lists keep their parent scope', () => {
  const renderRelated = (api = seededApi()) => {
    renderWithUI(
      <ResourceList
        resource={invoiceResource}
        embedded
        embeddedLabel="Invoices"
        initialSearch="filter[customer][eq]=c1"
      />,
      { api },
    )
    return { api, user: userEvent.setup() }
  }

  test('the scope is always sent, is not a chip, and its one-value column is hidden', async () => {
    const { api } = renderRelated()
    await screen.findByRole('table')
    expect(lastQuery(api)?.filter).toEqual({ op: 'eq', field: 'customer', value: 'c1' })
    // Nothing to remove: the list under a customer can never show every customer's invoices.
    expect(screen.queryByRole('list', { name: 'Active filters' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Clear all' })).toBeNull()
    expect(headerTexts()).not.toContain('Customer')
    expect(headerTexts()).toContain('Number')
    // Nor can a new filter on the same field replace it.
    expect(filterFieldOptions()).not.toContain('Customer')
  })

  test('the viewer’s own filters add to the scope, and Clear all keeps the scope', async () => {
    const { api, user } = renderRelated()
    await screen.findByRole('table')
    await user.selectOptions(screen.getByLabelText('Filter field'), 'status')
    await user.selectOptions(screen.getByLabelText('Value'), 'paid')
    await user.click(screen.getByRole('button', { name: 'Add filter' }))
    await waitFor(() =>
      expect(lastQuery(api)?.filter).toEqual({
        op: 'and',
        filters: [
          { op: 'eq', field: 'customer', value: 'c1' },
          { op: 'eq', field: 'status', value: 'paid' },
        ],
      }),
    )
    // Only the viewer's own filter is a chip.
    const chips = screen.getByRole('list', { name: 'Active filters' })
    expect(within(chips).getAllByRole('listitem')).toHaveLength(1)
    expect(chips).toHaveTextContent('Status is paid')
    await user.click(screen.getAllByRole('button', { name: 'Clear all' })[0] as HTMLElement)
    await waitFor(() =>
      expect(lastQuery(api)?.filter).toEqual({ op: 'eq', field: 'customer', value: 'c1' }),
    )
  })

  test('a full list page still shows its filters as removable chips', async () => {
    const api = seededApi()
    renderWithUI(
      <ResourceList resource={invoiceResource} initialSearch="filter[paid][eq]=true" />,
      {
        api,
      },
    )
    await screen.findByRole('table')
    const chips = screen.getByRole('list', { name: 'Active filters' })
    expect(chips).toHaveTextContent('Paid is true')
    expect(headerTexts()).toContain('Paid')
  })
})

describe('the title cell links to the record', () => {
  test('inside the router: a real link; a plain click goes through onView', async () => {
    const onView = vi.fn()
    renderWithUI(
      <Router>
        <ResourceList resource={invoiceResource} onView={onView} />
      </Router>,
    )
    const link = await screen.findByRole('link', { name: 'INV-1000' })
    expect(link).toHaveAttribute('href', '/invoices/inv-0001')
    expect(link).toHaveAttribute('data-sv-part', 'record-link')
    await userEvent.setup().click(link)
    expect(onView).toHaveBeenCalledTimes(1)
    expect(onView.mock.calls[0]?.[0]).toMatchObject({ id: 'inv-0001' })
    expect(window.location.pathname).toBe('/') // onView decides where to go
  })

  test('Ctrl/Cmd+click and middle click are left to the browser (new tab)', async () => {
    const onView = vi.fn()
    renderWithUI(
      <Router>
        <ResourceList resource={invoiceResource} onView={onView} />
      </Router>,
    )
    const link = await screen.findByRole('link', { name: 'INV-1000' })
    fireEvent.click(link, { ctrlKey: true })
    fireEvent.click(link, { metaKey: true })
    fireEvent.click(link, { button: 1 })
    expect(onView).not.toHaveBeenCalled()
    expect(window.location.pathname).toBe('/')
  })

  test('no link without a router, without onView, or when records cannot be viewed', async () => {
    renderWithUI(<ResourceList resource={invoiceResource} onView={() => {}} />)
    await screen.findByText('INV-1000')
    expect(screen.queryByRole('link', { name: 'INV-1000' })).toBeNull()
    const { unmount } = renderWithUI(
      <Router>
        <ResourceList
          resource={{
            ...invoiceResource,
            capabilities: { ...invoiceResource.capabilities, view: false },
          }}
          onView={() => {}}
        />
      </Router>,
    )
    await waitFor(() => expect(screen.getAllByText('INV-1000').length).toBe(2))
    expect(screen.queryByRole('link', { name: 'INV-1000' })).toBeNull()
    unmount()
  })
})

describe('each page names the browser tab (never with a record title)', () => {
  test('documentTitleFor joins the page and the app name', () => {
    expect(documentTitleFor('Invoices', 'Acme')).toBe('Invoices · Acme')
    expect(documentTitleFor('Invoices', '')).toBe('Invoices')
    expect(documentTitleFor('  ', 'Acme')).toBe('Acme')
  })

  test('a list page sets it and gives it back when it goes away; an embedded list does not', async () => {
    const { unmount } = renderWithUI(<ResourceList resource={invoiceResource} />)
    await waitFor(() => expect(document.title).toBe(`Invoices · ${BASE_TITLE}`))
    unmount()
    expect(document.title).toBe(BASE_TITLE)
    renderWithUI(
      <ResourceList resource={invoiceResource} embedded initialSearch="filter[customer][eq]=c1" />,
    )
    await screen.findByRole('table')
    expect(document.title).toBe(BASE_TITLE)
  })

  test('a detail page names the kind of record, not the record', async () => {
    renderWithUI(<ResourceDetail resource={invoiceResource} recordId="inv-0001" />)
    await screen.findByRole('heading', { name: 'INV-1000', level: 1 })
    expect(document.title).toBe(`Invoice · ${BASE_TITLE}`)
    expect(document.title).not.toContain('INV-1000')
  })

  test('create and edit forms say what they do', async () => {
    const { unmount } = renderWithUI(<ResourceForm resource={invoiceResource} />)
    await waitFor(() => expect(document.title).toBe(`New invoice · ${BASE_TITLE}`))
    unmount()
    renderWithUI(<ResourceForm resource={invoiceResource} recordId="inv-0001" />)
    await waitFor(() => expect(document.title).toBe(`Edit invoice · ${BASE_TITLE}`))
    expect(document.title).not.toContain('INV-1000')
  })
})

describe('the filter value box fits the field', () => {
  const field = (over: Partial<FieldDescriptor> & Pick<FieldDescriptor, 'name' | 'type'>) =>
    ({
      label: over.name,
      required: false,
      nullable: true,
      unique: false,
      readOnly: false,
      writeOnce: false,
      filterOperators: ['eq'],
      sortable: false,
      searchable: false,
      ...over,
    }) as FieldDescriptor
  const idField = field({ name: 'id', type: 'id', label: 'Id', filterOperators: ['eq', 'gt'] })
  const statusField = field({
    name: 'status',
    type: 'enum',
    label: 'Status',
    enumValues: ['draft', 'paid'],
    filterOperators: ['eq', 'ne', 'in'],
  })
  const placedField = field({
    name: 'placed_at',
    type: 'datetime',
    label: 'Placed at',
    filterOperators: ['gte', 'lte', 'between'],
  })
  const activeField = field({ name: 'active', type: 'boolean', label: 'Active' })
  const signedField = field({ name: 'signed_on', type: 'date', label: 'Signed on' })
  const orders: ResourceDescriptor = {
    ...invoiceResource,
    fields: [idField, statusField, placedField, activeField, signedField],
  }

  test('filterValueKind and defaultFilterField', () => {
    expect(filterValueKind(activeField, 'eq')).toBe('boolean')
    expect(filterValueKind(statusField, 'eq')).toBe('choice')
    expect(filterValueKind(statusField, 'ne')).toBe('choice')
    expect(filterValueKind(statusField, 'in')).toBe('text') // comma-separated values
    const { enumValues: _values, ...noValues } = statusField
    expect(filterValueKind(noValues, 'eq')).toBe('text')
    expect(filterValueKind(signedField, 'gte')).toBe('date')
    expect(filterValueKind(placedField, 'between')).toBe('datetime')
    expect(filterValueKind(field({ name: 'n', type: 'integer' }), 'eq')).toBe('text')
    expect(defaultFilterField([idField, statusField])?.name).toBe('status')
    expect(defaultFilterField([idField])?.name).toBe('id')
    expect(defaultFilterField([])).toBeUndefined()
  })

  const renderBar = () => {
    const onAdd = vi.fn()
    renderWithUI(<FilterBar resource={orders} filters={[]} onAdd={onAdd} onRemove={() => {}} />)
    return { onAdd, user: userEvent.setup() }
  }

  test('starts on the first field that is not the id, with the enum’s values to pick from', async () => {
    const { onAdd, user } = renderBar()
    expect(screen.getByLabelText('Filter field')).toHaveValue('status')
    const value = screen.getByLabelText('Value')
    expect(value.tagName).toBe('SELECT')
    expect(
      within(value)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Select…', 'draft', 'paid'])
    await user.selectOptions(value, 'paid')
    await user.click(screen.getByRole('button', { name: 'Add filter' }))
    expect(onAdd).toHaveBeenCalledWith({ field: 'status', op: 'eq', value: 'paid' })
    // "is any of" takes several values: back to a text box.
    await user.selectOptions(screen.getByLabelText('Operator'), 'in')
    expect(screen.getByLabelText('Value').tagName).toBe('INPUT')
    expect(screen.getByLabelText('Value')).toHaveValue('')
  })

  test('booleans are Yes / No', async () => {
    const { onAdd, user } = renderBar()
    await user.selectOptions(screen.getByLabelText('Filter field'), 'active')
    const value = screen.getByLabelText('Value')
    expect(
      within(value)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Select…', 'Yes', 'No'])
    await user.selectOptions(value, 'false')
    await user.click(screen.getByRole('button', { name: 'Add filter' }))
    expect(onAdd).toHaveBeenCalledWith({ field: 'active', op: 'eq', value: false })
  })

  test('dates use a date picker; an empty choice is refused, not sent', async () => {
    const { onAdd, user } = renderBar()
    await user.selectOptions(screen.getByLabelText('Filter field'), 'signed_on')
    expect(screen.getByLabelText('Value')).toHaveAttribute('type', 'date')
    fireEvent.change(screen.getByLabelText('Value'), { target: { value: '2027-01-01' } })
    await user.click(screen.getByRole('button', { name: 'Add filter' }))
    expect(onAdd).toHaveBeenCalledWith({ field: 'signed_on', op: 'eq', value: '2027-01-01' })
    await user.selectOptions(screen.getByLabelText('Filter field'), 'active')
    await user.click(screen.getByRole('button', { name: 'Add filter' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter a valid value for Active.')
    expect(onAdd).toHaveBeenCalledTimes(1)
  })

  test('date-times are picked on the local clock and sent as ISO instants (both ends of between)', async () => {
    const { onAdd, user } = renderBar()
    await user.selectOptions(screen.getByLabelText('Filter field'), 'placed_at')
    await user.selectOptions(screen.getByLabelText('Operator'), 'between')
    expect(screen.getByLabelText('From')).toHaveAttribute('type', 'datetime-local')
    expect(screen.getByLabelText('To')).toHaveAttribute('type', 'datetime-local')
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2027-01-01T09:30' } })
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2027-01-31T18:00' } })
    await user.click(screen.getByRole('button', { name: 'Add filter' }))
    expect(onAdd).toHaveBeenCalledWith({
      field: 'placed_at',
      op: 'between',
      from: new Date('2027-01-01T09:30').toISOString(),
      to: new Date('2027-01-31T18:00').toISOString(),
    })
  })

  test('switching the field clears a value typed for the previous one', async () => {
    const { user } = renderBar()
    await user.selectOptions(screen.getByLabelText('Filter field'), 'id')
    await user.type(screen.getByLabelText('Value'), '42')
    await user.selectOptions(screen.getByLabelText('Filter field'), 'signed_on')
    expect(screen.getByLabelText('Value')).toHaveValue('')
  })
})

describe('numbers typed with thousands grouping', () => {
  test.each([
    ['1,250.50', 'en', '1250.50', 1250.5],
    ['-1,250', 'en', '-1250', -1250],
    ['1,234,567.5', 'en', '1234567.5', 1234567.5],
    ['12,50,000', 'en-IN', '1250000', 1250000],
    ['1.250,50', 'de', '1250.50', 1250.5],
    // The silent bug: German "1.250" (one thousand two hundred fifty) used to become 1.25.
    ['1.250', 'de', '1250', 1250],
    ['1 250,5', 'fr', '1250.5', 1250.5],
    ['1\u202f250,5', 'fr', '1250.5', 1250.5],
  ])('%s in %s', (typed, locale, text, number) => {
    expect(numericText(typed, locale)).toBe(text)
    expect(parseTypedNumber(typed, locale)).toBe(number)
  })

  test.each([
    ['1,25', 'en'], // not a grouping: refused, never guessed
    ['12,3456', 'en'],
    [',250', 'en'],
    ['1,,250', 'en'],
    ['1.250.5', 'de'],
  ])('%s in %s stays text (validation says "must be a number")', (typed, locale) => {
    expect(withoutGrouping(typed, locale)).toBe(typed)
    expect(parseTypedNumber(typed, locale)).toBe(typed)
  })

  test('ungrouped input behaves exactly as before', () => {
    expect(parseTypedNumber('1250.50', 'en')).toBe(1250.5)
    expect(parseTypedNumber('1,5', 'de')).toBe(1.5)
    expect(parseTypedNumber('1.5', 'de')).toBe(1.5)
    expect(numericText('1250.', 'en')).toBe('1250')
    expect(parseTypedNumber('', 'en')).toBeNull()
  })
})
