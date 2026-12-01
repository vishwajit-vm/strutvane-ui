// Form values → API values, for EVERY field kind a real manifest carries (acceptance 2026-12-01
// F-03 / F-04 / F-08). Each coerced value is checked against a port of the framework's own write
// validation (`columnIssue`), using the acceptance app's real column metadata, so "the form
// sends what the API accepts" is tested for the whole class, not one widget.
import type { FieldDescriptor, ResourceDescriptor } from '@strutvane/framework/contracts'
import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import {
  buildPayload,
  effectiveRequired,
  emptyFieldValue,
  fieldDefault,
  initialFieldValue,
  isBlank,
  isIntegerField,
  toApiValue,
} from '../../src/core/form-values.ts'
import { InvalidJsonText } from '../../src/core/validation.ts'
import { formFields } from '../../src/react/ResourceForm.tsx'
import { accAppManifest } from '../fixtures/acc-app-manifest.ts'
import { accAppTables } from '../fixtures/acc-app-resources.ts'
import { columnIssue } from '../fixtures/strict-api.ts'

const resourceOf = (path: string): ResourceDescriptor => {
  const r = accAppManifest.resources.find((x) => x.path === path)
  if (!r) throw new Error(`no ${path} in the fixture`)
  return r
}
const fieldOf = (path: string, name: string): FieldDescriptor => {
  const f = resourceOf(path).fields.find((x) => x.name === name)
  if (!f) throw new Error(`no ${path}.${name} in the fixture`)
  return f
}
const columnOf = (path: string, name: string) => {
  const c = accAppTables.find((t) => t.route === path)?.fields.find((x) => x.name === name)
  if (!c) throw new Error(`no column ${path}.${name}`)
  return c
}

/** What widgets really hold for each field (a `<select>` yields text, inputs yield text…). */
const WIDGET_VALUES: readonly (readonly [string, string, unknown, unknown])[] = [
  // path, field, what the widget holds, what the API must receive
  ['orders', 'customer_id', '12', 12], // F-03: the relation select's option value
  ['order-items', 'order_id', '7', 7],
  ['order-items', 'product_id', { id: '3', name: 'Blue widget' }, 3], // embedded (include)
  ['products', 'warehouse_id', '2', 2],
  ['customers', 'loyalty_points', '40', 40],
  ['customers', 'loyalty_points', 40, 40],
  ['customers', 'lifetime_cents', '9007199254740991', 9007199254740991],
  ['products', 'stock', ' 5 ', 5],
  ['customers', 'rating', '4.5', 4.5],
  ['customers', 'rating', 4.5, 4.5],
  ['orders', 'total', '1250.50', '1250.50'], // decimal: exact text is kept (the API accepts it)
  ['orders', 'total', 1250.5, 1250.5], // …and a number too
  ['customers', 'is_active', true, true],
  ['customers', 'is_active', 'true', true],
  ['customers', 'is_active', 'false', false],
  ['customers', 'birthday', '1990-05-17', '1990-05-17'],
  ['customers', 'birthday', '1990-05-17T00:00:00.000Z', '1990-05-17'],
  ['orders', 'shipped_at', '2026-12-01T10:30:00+02:00', '2026-12-01T08:30:00.000Z'],
  ['orders', 'shipped_at', '2026-12-01T08:30:00Z', '2026-12-01T08:30:00.000Z'],
  ['customers', 'preferences', { theme: 'dark' }, { theme: 'dark' }],
  ['customers', 'preferences', '{"theme":"dark"}', { theme: 'dark' }],
  ['customers', 'preferences', [1, 2], [1, 2]],
  ['customers', 'tier', 'gold', 'gold'],
  ['customers', 'name', 'Ada', 'Ada'],
  ['customers', 'notes', 'Line one', 'Line one'],
  ['orders', 'number', 1001, '1001'],
]

describe('toApiValue: what the API receives for every field kind', () => {
  test.each(WIDGET_VALUES)('%s.%s: %j → %j, accepted by the API', (path, name, held, sent) => {
    const value = toApiValue(fieldOf(path, name), held)
    expect(value).toEqual(sent)
    expect(columnIssue(columnOf(path, name), value)).toBeUndefined()
  })

  test('a datetime-local value (no offset) is the viewer’s wall clock, sent as a UTC instant', () => {
    const value = toApiValue(fieldOf('orders', 'shipped_at'), '2026-12-01T10:30')
    expect(value).toBe(new Date('2026-12-01T10:30').toISOString())
    expect(columnIssue(columnOf('orders', 'shipped_at'), value)).toBeUndefined()
  })

  test('Date objects from custom widgets: dates as the local day, instants in UTC', () => {
    const d = new Date(2026, 0, 31, 23, 30)
    expect(toApiValue(fieldOf('customers', 'birthday'), d)).toBe('2026-01-31')
    expect(toApiValue(fieldOf('orders', 'shipped_at'), d)).toBe(d.toISOString())
  })

  test('blank values are null, for every kind', () => {
    for (const r of accAppManifest.resources)
      for (const f of r.fields) {
        if (f.type === 'boolean' || f.type === 'array') continue
        expect(toApiValue(f, '')).toBeNull()
        expect(toApiValue(f, '   ')).toBeNull()
        expect(toApiValue(f, null)).toBeNull()
        expect(toApiValue(f, undefined)).toBeNull()
      }
  })

  test('values that cannot be coerced are passed through for validation to name', () => {
    expect(toApiValue(fieldOf('orders', 'customer_id'), 'abc')).toBe('abc')
    expect(toApiValue(fieldOf('customers', 'loyalty_points'), '1.5')).toBe('1.5')
    expect(toApiValue(fieldOf('customers', 'loyalty_points'), '99999999999999999999')).toBe(
      '99999999999999999999',
    ) // beyond 2^53: never silently rounded
    expect(toApiValue(fieldOf('customers', 'rating'), 'x')).toBe('x')
    expect(toApiValue(fieldOf('customers', 'is_active'), 'maybe')).toBe('maybe')
    expect(toApiValue(fieldOf('customers', 'birthday'), '17/05/1990')).toBe('17/05/1990')
    expect(toApiValue(fieldOf('customers', 'birthday'), '2026-02-30')).toBe('2026-02-30')
    expect(toApiValue(fieldOf('orders', 'shipped_at'), 'yesterday')).toBe('yesterday')
    expect(toApiValue(fieldOf('orders', 'shipped_at'), '2026-13-45T99:00')).toBe('2026-13-45T99:00')
    const bad = new InvalidJsonText('{oops')
    expect(toApiValue(fieldOf('customers', 'preferences'), bad)).toBe(bad)
    expect(toApiValue(fieldOf('customers', 'preferences'), '{oops')).toBeInstanceOf(InvalidJsonText)
    // A JSON field may hold a plain string: it is not parsed.
    expect(toApiValue(fieldOf('customers', 'preferences'), 'hello')).toBe('hello')
  })

  test('a relation whose key is not an integer (uuid) keeps the text', () => {
    const uuidFk: FieldDescriptor = { ...fieldOf('orders', 'customer_id') }
    const { schema: _drop, ...noSchema } = uuidFk
    expect(toApiValue(noSchema, 'b3f1c3a0-0000-4000-8000-000000000000')).toBe(
      'b3f1c3a0-0000-4000-8000-000000000000',
    )
    expect(isIntegerField(noSchema)).toBe(false)
  })

  test('array items are coerced per item property', () => {
    const lines: FieldDescriptor = {
      name: 'lines',
      type: 'array',
      label: 'Lines',
      required: false,
      nullable: true,
      unique: false,
      readOnly: false,
      writeOnce: false,
      filterOperators: [],
      sortable: false,
      searchable: false,
      schema: {
        type: 'array',
        items: {
          type: 'object',
          properties: { qty: { type: 'integer' }, price: { type: 'number' }, note: {} },
        },
      },
    }
    expect(toApiValue(lines, [{ qty: '2', price: '1.5', note: '' }, 'x'])).toEqual([
      { qty: 2, price: 1.5, note: null },
      'x',
    ])
    expect(toApiValue(lines, 'not an array')).toBe('not an array')
  })

  test('property: every integer text within 2^53 becomes that exact number for every integer field', () => {
    const integerFields = accAppManifest.resources.flatMap((r) =>
      r.fields.filter((f) => !f.readOnly && isIntegerField(f)).map((f) => [r.path, f] as const),
    )
    expect(integerFields.length).toBeGreaterThanOrEqual(7) // FKs, integers, big integers
    fc.assert(
      fc.property(
        fc.integer({ min: Number.MIN_SAFE_INTEGER, max: Number.MAX_SAFE_INTEGER }),
        fc.constantFrom(...integerFields),
        (n, [path, f]) => {
          const value = toApiValue(f, String(n))
          return value === n && columnIssue(columnOf(path, f.name), value) === undefined
        },
      ),
    )
  })
})

describe('buildPayload on create (F-04): empty fields are omitted, never null for NOT NULL', () => {
  const create = (path: string, values: Record<string, unknown>) => {
    const fields = formFields(resourceOf(path), 'create')
    const initial = Object.fromEntries(
      fields.map(({ field }) => [field.name, initialFieldValue(field, undefined)]),
    )
    return buildPayload(fields, { ...initial, ...values }, initial, 'create')
  }

  test('products: stock, price, published_at, attributes left empty are not sent', () => {
    const body = create('products', { name: 'Widget', sku: 'W-1' })
    expect(body).toEqual({ name: 'Widget', sku: 'W-1', active: false })
  })

  test('orders: an enum left on "Select…" and an empty decimal are omitted; the FK is a number', () => {
    const body = create('orders', { customer_id: '12', number: 'A-1', ordered_on: '2026-12-01' })
    expect(body).toEqual({ customer_id: 12, number: 'A-1', ordered_on: '2026-12-01' })
    expect('status' in body).toBe(false)
  })

  test('every create body from empty inputs passes the API’s validation, for every resource', () => {
    for (const table of accAppTables) {
      const body = create(table.route, {})
      for (const [key, value] of Object.entries(body)) {
        const column = table.fields.find((c) => c.name === key)
        expect(column, `${table.route}.${key} is a column`).toBeDefined()
        if (column) expect(columnIssue(column, value), `${table.route}.${key}`).toBeUndefined()
      }
    }
  })

  test('read-only fields, ids and collection relations are never sent', () => {
    const r = resourceOf('customers')
    const fields = [
      ...formFields(r, 'create'),
      { field: fieldOf('customers', 'id'), readOnly: false },
      { field: fieldOf('customers', 'created_at'), readOnly: true },
      {
        field: { ...fieldOf('customers', 'notes'), name: 'orders', type: 'hasMany' },
        readOnly: false,
      },
    ]
    const body = buildPayload(
      fields,
      { id: '9', created_at: '2026-01-01T00:00:00Z', orders: [1], name: 'Ada' },
      {},
      'create',
    )
    expect(body).toEqual({ name: 'Ada' })
  })

  test('a nullable field the person cleared after a default was prefilled is sent as null', () => {
    const notes: FieldDescriptor = {
      ...fieldOf('customers', 'notes'),
      schema: { default: 'VIP' },
    }
    const fields = [{ field: notes, readOnly: false }]
    expect(buildPayload(fields, { notes: '' }, { notes: 'VIP' }, 'create')).toEqual({ notes: null })
    expect(buildPayload(fields, { notes: 'VIP' }, { notes: 'VIP' }, 'create')).toEqual({
      notes: 'VIP',
    })
    // NOT NULL: clearing a prefilled default omits it (the column default applies), never null.
    const stock: FieldDescriptor = { ...fieldOf('products', 'stock'), schema: { default: 0 } }
    expect(
      buildPayload([{ field: stock, readOnly: false }], { stock: null }, { stock: 0 }, 'create'),
    ).toEqual({})
  })
})

describe('buildPayload on edit: only changed fields, compared after coercion', () => {
  const record = { id: '5', customer_id: 12, number: 'A-1', status: 'placed', total: '10.00' }
  const fields = formFields(resourceOf('orders'), 'edit')
  const initial = Object.fromEntries(
    fields.map(({ field }) => [field.name, record[field.name as keyof typeof record] ?? null]),
  )

  test('the relation select holding "12" for a stored 12 is not a change', () => {
    expect(buildPayload(fields, { ...initial, customer_id: '12' }, initial, 'edit')).toEqual({})
  })

  test('a changed relation is sent as a number', () => {
    expect(buildPayload(fields, { ...initial, customer_id: '13' }, initial, 'edit')).toEqual({
      customer_id: 13,
    })
  })

  test('a cleared nullable field is sent as null', () => {
    const withNotes = { ...initial, notes: 'x' }
    expect(buildPayload(fields, { ...withNotes, notes: null }, withNotes, 'edit')).toEqual({
      notes: null,
    })
  })
})

describe('defaults (F-08): read from the field schema’s JSON Schema `default`', () => {
  test('the framework 0.2.0-next.4 manifest carries no defaults (what is missing upstream)', () => {
    for (const r of accAppManifest.resources)
      for (const f of r.fields) expect(fieldDefault(f), `${r.path}.${f.name}`).toBeUndefined()
    // …although resources.json has them:
    expect(columnOf('customers', 'is_active').default).toBe(true)
    expect(columnOf('customers', 'tier').default).toBe('bronze')
  })

  test('with `schema.default` (resources.json values), each default is used, coerced', () => {
    const withDefault = (path: string, name: string): FieldDescriptor => {
      const f = fieldOf(path, name)
      return { ...f, schema: { ...f.schema, default: columnOf(path, name).default } }
    }
    expect(fieldDefault(withDefault('customers', 'is_active'))).toBe(true)
    expect(fieldDefault(withDefault('customers', 'tier'))).toBe('bronze')
    expect(fieldDefault(withDefault('customers', 'loyalty_points'))).toBe(0)
    expect(fieldDefault(withDefault('customers', 'lifetime_cents'))).toBe(0)
    expect(fieldDefault(withDefault('orders', 'status'))).toBe('draft')
    expect(fieldDefault(withDefault('orders', 'total'))).toBe(0)
    expect(initialFieldValue(withDefault('customers', 'is_active'), undefined)).toBe(true)
    // A record's own value always wins over the default.
    expect(initialFieldValue(withDefault('customers', 'is_active'), { is_active: false })).toBe(
      false,
    )
  })

  test('defaults that do not fit the field are ignored', () => {
    const f = (path: string, name: string, value: unknown): FieldDescriptor => {
      const base = fieldOf(path, name)
      return { ...base, schema: { ...base.schema, default: value } }
    }
    expect(fieldDefault(f('customers', 'tier', 'platinum'))).toBeUndefined()
    expect(fieldDefault(f('customers', 'is_active', 'yes'))).toBeUndefined()
    expect(fieldDefault(f('customers', 'loyalty_points', 1.5))).toBeUndefined()
    expect(fieldDefault(f('orders', 'total', 'abc'))).toBeUndefined()
    expect(fieldDefault(f('customers', 'rating', 'x'))).toBeUndefined()
    expect(fieldDefault(f('customers', 'birthday', 'CURRENT_DATE'))).toBeUndefined()
    expect(fieldDefault(f('orders', 'shipped_at', 'CURRENT_TIMESTAMP'))).toBeUndefined()
    expect(fieldDefault(f('customers', 'name', 7))).toBe('7')
    expect(fieldDefault(f('customers', 'preferences', { a: 1 }))).toEqual({ a: 1 })
    expect(fieldDefault(f('orders', 'customer_id', 3))).toBe(3)
    expect(fieldDefault(f('orders', 'shipped_at', '2026-01-01T00:00:00Z'))).toBe(
      '2026-01-01T00:00:00.000Z',
    )
    expect(fieldDefault(f('customers', 'birthday', '2000-01-01'))).toBe('2000-01-01')
    // `default: null`: only meaningful for nullable fields.
    expect(fieldDefault(f('customers', 'notes', null))).toBeNull()
    expect(fieldDefault(f('products', 'stock', null))).toBeUndefined()
  })
})

describe('helpers', () => {
  test('isBlank and emptyFieldValue', () => {
    expect([undefined, null, '', '  '].every(isBlank)).toBe(true)
    expect([0, false, [], 'a'].some(isBlank)).toBe(false)
    expect(emptyFieldValue(fieldOf('customers', 'is_active'))).toBe(false)
    expect(emptyFieldValue({ ...fieldOf('customers', 'notes'), type: 'array' })).toEqual([])
    expect(emptyFieldValue(fieldOf('customers', 'notes'))).toBeNull()
  })

  test('effectiveRequired: NOT NULL scalars are required on edit only', () => {
    expect(effectiveRequired(fieldOf('products', 'stock'), 'create')).toBe(false)
    expect(effectiveRequired(fieldOf('products', 'stock'), 'edit')).toBe(true)
    expect(effectiveRequired(fieldOf('orders', 'status'), 'edit')).toBe(true)
    expect(effectiveRequired(fieldOf('products', 'description'), 'edit')).toBe(false)
    expect(effectiveRequired(fieldOf('products', 'active'), 'edit')).toBe(false)
    expect(effectiveRequired(fieldOf('products', 'slug'), 'edit')).toBe(false) // read-only
    expect(effectiveRequired(fieldOf('products', 'name'), 'create')).toBe(true)
  })
})
