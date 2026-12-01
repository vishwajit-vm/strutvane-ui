/**
 * A fake API that validates writes EXACTLY like the framework's default form request
 * (`schemaFromMetadata` in @strutvane/framework 0.2.0-next.4, `src/validation/from-metadata.ts`),
 * from the acceptance app's real column metadata:
 * - integers and foreign keys must be JSON numbers and whole (`"12"` → 422 `invalid_type`);
 * - `number` casts numbers; decimals a number or decimal text; booleans `true`/`false`;
 *   dates `YYYY-MM-DD`; datetimes ISO instants in UTC (`Z`, no other offset); enums one of
 *   their values; strings text within `maxLength`;
 * - `null` only for nullable columns; on create, required columns must be present;
 * - keys outside the writable columns → 422 `unknown_field`;
 * - on create, omitted columns get their default (like the database).
 *
 * The lenient `FakeApi` validates with the CLIENT's rules, which is how F-03/F-04 slipped through:
 * this one is the server's view. Records come back like the real API: numeric ids (normalised to
 * strings by the HTTP client, so they are strings here) and numeric foreign keys.
 */
import type {
  ListQuery,
  ListResult,
  QueryFilter,
  ValidationIssue,
} from '@strutvane/framework/contracts'
import { ApiProblemError } from '../../src/core/problems.ts'
import type { ApiRecord, MutationOptions, ResourceApi } from '../../src/core/types.ts'
import { accAppTables, type ColumnMeta, type TableMeta } from './acc-app-resources.ts'
import { problem } from './fake-api.ts'

type Row = Record<string, unknown> & { id: string }

const DECIMAL = /^-?\d{1,30}(\.\d{1,30})?$/
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
// Zod 4 `z.iso.datetime()` default: UTC `Z` only, optional fraction.
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z$/

/** One write as the API received it. */
export interface StrictWrite {
  readonly method: 'create' | 'update'
  readonly path: string
  readonly id?: string
  readonly body: Readonly<Record<string, unknown>>
  readonly status: 201 | 200 | 422
  readonly issues: readonly ValidationIssue[]
}

/** Validate one value against a column, framework-style; returns an issue code or undefined. */
export function columnIssue(column: ColumnMeta, value: unknown): string | undefined {
  if (value === null) return column.nullable ? undefined : 'invalid_type'
  if (column.options !== undefined && column.options.length > 0)
    return typeof value === 'string' && column.options.includes(value) ? undefined : 'invalid_value'
  switch (column.cast) {
    case 'integer':
      if (typeof value !== 'number') return 'invalid_type'
      return Number.isInteger(value) ? undefined : 'invalid_type'
    case 'number':
      return typeof value === 'number' ? undefined : 'invalid_type'
    case 'decimal':
      if (typeof value === 'number') return Number.isFinite(value) ? undefined : 'custom'
      return typeof value === 'string' && DECIMAL.test(value) ? undefined : 'invalid_type'
    case 'boolean':
      return typeof value === 'boolean' ? undefined : 'invalid_type'
    case 'datetime':
      return typeof value === 'string' && ISO_INSTANT.test(value) ? undefined : 'invalid_format'
    case 'date':
      return typeof value === 'string' && ISO_DATE.test(value) ? undefined : 'invalid_format'
    case 'json':
      return undefined
    default: {
      if (typeof value !== 'string') return 'invalid_type'
      const text = value.trim()
      if (column.required && text === '') return 'too_small'
      if (column.maxLength !== undefined && text.length > column.maxLength) return 'too_big'
      return undefined
    }
  }
}

const writable = (column: ColumnMeta): boolean => column.fillable && column.kind !== 'id'

export class StrictApi implements ResourceApi {
  readonly writes: StrictWrite[] = []
  readonly lists: { readonly path: string; readonly query: ListQuery }[] = []
  private readonly tables = new Map<string, Row[]>()
  private seq = 100

  constructor(seed: Readonly<Record<string, readonly Row[]>> = {}) {
    for (const t of accAppTables) this.tables.set(t.route, [...(seed[t.route] ?? [])])
  }

  rows(path: string): readonly Row[] {
    return this.table(path)
  }

  async list(path: string, query: ListQuery): Promise<ListResult<ApiRecord>> {
    this.lists.push({ path, query })
    let rows = [...this.table(path)]
    const filter = query.filter
    if (filter) rows = rows.filter((r) => matchesEq(filter, r))
    const size = query.page?.size ?? 25
    const number = query.page?.kind === 'offset' ? query.page.number : 1
    const data = rows.slice((number - 1) * size, number * size)
    return {
      data,
      meta: { page: { size, number, hasMore: number * size < rows.length, total: rows.length } },
    }
  }

  async get(path: string, id: string): Promise<ApiRecord> {
    const row = this.table(path).find((r) => r.id === id)
    if (!row) throw new ApiProblemError(problem(404, 'not_found', 'Not found'))
    return row
  }

  async create(
    path: string,
    values: Readonly<Record<string, unknown>>,
    _options?: MutationOptions,
  ): Promise<ApiRecord> {
    const meta = this.meta(path)
    const issues = this.validate(meta, values, 'create')
    this.writes.push({
      method: 'create',
      path,
      body: values,
      status: issues.length ? 422 : 201,
      issues,
    })
    if (issues.length > 0) this.refuse(issues)
    const row: Row = { id: String(++this.seq) }
    for (const column of meta.fields) {
      if (column.kind === 'id') continue
      row[column.name] = Object.hasOwn(values, column.name)
        ? values[column.name]
        : (column.default ?? null)
    }
    this.table(path).push(row)
    return row
  }

  async update(
    path: string,
    id: string,
    values: Readonly<Record<string, unknown>>,
    _options?: MutationOptions,
  ): Promise<ApiRecord> {
    const meta = this.meta(path)
    const issues = this.validate(meta, values, 'update')
    this.writes.push({
      method: 'update',
      path,
      id,
      body: values,
      status: issues.length ? 422 : 200,
      issues,
    })
    if (issues.length > 0) this.refuse(issues)
    const table = this.table(path)
    const index = table.findIndex((r) => r.id === id)
    const current = table[index]
    if (!current) throw new ApiProblemError(problem(404, 'not_found', 'Not found'))
    const updated: Row = { ...current, ...values, id }
    table[index] = updated
    return updated
  }

  async delete(): Promise<void> {}

  private validate(
    meta: TableMeta,
    values: Readonly<Record<string, unknown>>,
    mode: 'create' | 'update',
  ): ValidationIssue[] {
    const issues: ValidationIssue[] = []
    const columns = new Map(meta.fields.filter(writable).map((c) => [c.name, c]))
    for (const key of Object.keys(values)) {
      if (!columns.has(key))
        issues.push({ path: [key], field: key, code: 'unknown_field', message: `${key}: unknown` })
    }
    for (const column of columns.values()) {
      const present = Object.hasOwn(values, column.name)
      if (!present) {
        if (mode === 'create' && column.required)
          issues.push(issueOf(column, 'invalid_type', 'is required'))
        continue
      }
      const code = columnIssue(column, values[column.name])
      if (code !== undefined) issues.push(issueOf(column, code, `is invalid (${code})`))
    }
    return issues
  }

  private refuse(issues: readonly ValidationIssue[]): never {
    throw new ApiProblemError({ ...problem(422, 'validation_failed', 'Validation failed'), issues })
  }

  private meta(path: string): TableMeta {
    const meta = accAppTables.find((t) => t.route === path)
    if (!meta) throw new ApiProblemError(problem(404, 'not_found', 'Not found'))
    return meta
  }

  private table(path: string): Row[] {
    const t = this.tables.get(path)
    if (!t) throw new ApiProblemError(problem(404, 'not_found', 'Not found'))
    return t
  }
}

/** `eq` comparisons (and `and` of them): enough for relation lists; anything else matches. */
function matchesEq(filter: QueryFilter, row: Readonly<Record<string, unknown>>): boolean {
  if (filter.op === 'and') return filter.filters.every((f) => matchesEq(f, row))
  if (filter.op === 'eq') return String(row[String(filter.field)]) === String(filter.value)
  return true
}

function issueOf(column: ColumnMeta, code: string, text: string): ValidationIssue {
  return { path: [column.name], field: column.name, code, message: `${column.name} ${text}.` }
}
