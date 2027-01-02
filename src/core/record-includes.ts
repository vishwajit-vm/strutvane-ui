/**
 * Loading one record together with the titles of its belongsTo relations (issue #60).
 *
 * A detail page shows a title for every foreign key (Doctor, Department, …). Looking each one up
 * separately costs one request per relation, all at once, which is exactly what trips the API's
 * rate limiter. The framework's CRUD API can embed them in the record itself with `?include=`
 * (RFC-0009, one level; framework 0.4 and later), so the page asks for the record once with the
 * relations named, and only what that doesn't cover falls back to the batched lookups.
 *
 * **Naming.** The manifest describes a foreign key (`doctor_id`, target `Doctor`) but not the
 * relation method's name, which is what `?include=` takes. The framework's own rule
 * (`referenceOf`, and the methods `node strut migrate` writes) names it after the column:
 * `doctor_id` → `doctor()`, `from_warehouse_id` → `fromWarehouse()`. A relation named otherwise
 * is refused with 422 `include_not_allowed` naming it; that name is then dropped and remembered.
 *
 * **Capability, not version.** Nothing here assumes a framework version. Only a transport with an
 * include reader (the built-in HTTP client) sends `?include=`, at most {@link MAX_RECORD_INCLUDES}
 * names, only to targets this actor may list (an explicit include of a refused target is a 403).
 * Any refusal (422, 400 or 403) falls back to a plain `GET` and is remembered per API and
 * resource, so a server without includes costs one extra request per resource per session, never
 * a failed page.
 *
 * Internal: not exported from the package entry points.
 *
 * @module
 */
import type {
  FieldDescriptor,
  ResourceDescriptor,
  ResourceManifest,
} from '@strutvane/framework/contracts'
import { includeReaderOf } from './include-reader.ts'
import { isApiProblemError } from './problems.ts'
import type { ApiRecord, ResourceApi } from './types.ts'

/** The most relation names one request includes (the framework refuses more than 5). */
export const MAX_RECORD_INCLUDES = 5

/** One belongsTo relation to embed: the foreign-key field, its include name and its target. */
export interface RecordInclude {
  readonly field: FieldDescriptor
  readonly name: string
  readonly target: ResourceDescriptor
}

/** What {@link loadRecordWithIncludes} returns. */
export interface RecordWithIncludes {
  /** The record, without the embedded relations (the same shape a plain `get` returns). */
  readonly record: ApiRecord
  /**
   * The embedded related records, by foreign-key field name: a record, or `null` when the server
   * embedded nothing for a set key (deleted, or hidden from this actor). A field missing from the
   * map was not included: look it up the usual way.
   */
  readonly included: ReadonlyMap<
    string,
    { readonly target: ResourceDescriptor; readonly record: ApiRecord | null }
  >
}

const IDENTIFIER = /^[A-Za-z][A-Za-z0-9]*$/

/**
 * The relation name the framework gives a foreign key: the column without its `_id` / `Id`
 * suffix, in camelCase. `undefined` when the field has no such suffix (no name to guess).
 *
 * @example
 * includeNameFor('from_warehouse_id') // 'fromWarehouse'
 */
export function includeNameFor(fieldName: string): string | undefined {
  let base: string
  if (/_id$/.test(fieldName)) base = fieldName.slice(0, -3)
  else if (/[a-z0-9]Id$/.test(fieldName)) base = fieldName.slice(0, -2)
  else return undefined
  const name = base
    .split('_')
    .filter((part) => part !== '')
    .map((part, i) => (i === 0 ? part : part.charAt(0).toUpperCase() + part.slice(1)))
    .join('')
  return IDENTIFIER.test(name) ? name : undefined
}

/**
 * The belongsTo relations of `resource` worth embedding on its detail page, in field order: a
 * named target this actor may list, a guessable include name that is not also a field name, and
 * not in `refused`. At most {@link MAX_RECORD_INCLUDES}.
 *
 * @example
 * belongsToIncludes(encounters, manifest) // [{ field: doctor_id, name: 'doctor', target: Doctor }, …]
 */
export function belongsToIncludes(
  resource: ResourceDescriptor,
  manifest: Pick<ResourceManifest, 'resources'>,
  refused: ReadonlySet<string> = new Set(),
): RecordInclude[] {
  const fieldNames = new Set(resource.fields.map((f) => f.name))
  const out: RecordInclude[] = []
  for (const field of resource.fields) {
    if (out.length >= MAX_RECORD_INCLUDES) break
    if (field.type !== 'belongsTo' || field.relation?.kind !== 'belongsTo') continue
    const target = manifest.resources.find((r) => r.name === field.relation?.target)
    if (!target?.capabilities.list) continue
    const name = includeNameFor(field.name)
    if (name === undefined || fieldNames.has(name) || refused.has(name)) continue
    if (out.some((include) => include.name === name)) continue
    out.push({ field, name, target })
  }
  return out
}

/**
 * The include names a failed include request refused, or `undefined` when the failure is not a
 * refusal of includes (a 404, a 5xx, a network failure: the page shows those as usual). An empty
 * array means "refused, but the server didn't say which": drop them all.
 */
export function refusedIncludeNames(
  error: unknown,
  asked: readonly string[],
): readonly string[] | undefined {
  if (!isApiProblemError(error)) return undefined
  const { status, issues } = error.problem
  if (status === 403) return []
  if (status !== 422 && status !== 400) return undefined
  const named = new Set<string>()
  for (const issue of issues ?? []) {
    const relation = issue.params?.['relation']
    if (issue.code !== 'include_not_allowed' || typeof relation !== 'string') return []
    if (!asked.includes(relation)) return []
    named.add(relation)
  }
  return named.size === 0 ? [] : [...named]
}

/** Per API, per resource path: include names refused before (`'*'`: every name). */
const refusals = new WeakMap<ResourceApi, Map<string, Set<string>>>()

function refusedFor(api: ResourceApi, path: string): Set<string> {
  let perApi = refusals.get(api)
  if (!perApi) {
    perApi = new Map()
    refusals.set(api, perApi)
  }
  let names = perApi.get(path)
  if (!names) {
    names = new Set()
    perApi.set(path, names)
  }
  return names
}

/** The record without the embedded relations, plus what they held. */
function split(record: ApiRecord, includes: readonly RecordInclude[]): RecordWithIncludes {
  const rest: Record<string, unknown> = { ...record }
  const included = new Map<
    string,
    { readonly target: ResourceDescriptor; readonly record: ApiRecord | null }
  >()
  for (const { field, name, target } of includes) {
    if (!(name in rest)) continue // the server didn't embed it: look it up the usual way
    const value = rest[name]
    delete rest[name]
    if (value === null) included.set(field.name, { target, record: null })
    else if (typeof value === 'object' && !Array.isArray(value)) {
      const id = (value as { id?: unknown }).id
      if (typeof id === 'string' && id !== '')
        included.set(field.name, { target, record: value as ApiRecord })
      else if (typeof id === 'number' && Number.isFinite(id))
        included.set(field.name, { target, record: { ...(value as object), id: String(id) } })
    }
  }
  return { record: rest as ApiRecord, included }
}

/**
 * `GET {path}/{id}` with the record's belongsTo titles embedded when the transport and the server
 * allow it, else a plain `get` (see the module comment for the fallback rules).
 *
 * @example
 * const { record, included } = await loadRecordWithIncludes(api, encounters, manifest, '12')
 * included.get('doctor_id')?.record?.['name'] // 'Dr Rao'
 */
export async function loadRecordWithIncludes(
  api: ResourceApi,
  resource: ResourceDescriptor,
  manifest: Pick<ResourceManifest, 'resources'>,
  id: string,
  signal?: AbortSignal,
): Promise<RecordWithIncludes> {
  const plain = async (): Promise<RecordWithIncludes> => ({
    record: await api.get(resource.path, id, signal),
    included: new Map(),
  })
  const reader = includeReaderOf(api)
  if (!reader) return plain()
  const refused = refusedFor(api, resource.path)
  // At most two include attempts: the first, and one without the names it refused.
  for (let attempt = 0; attempt < 2; attempt++) {
    if (refused.has('*')) return plain()
    const includes = belongsToIncludes(resource, manifest, refused)
    if (includes.length === 0) return plain()
    const names = includes.map((include) => include.name)
    try {
      return split(await reader(resource.path, id, names, signal), includes)
    } catch (error) {
      if (signal?.aborted) throw error
      const dropped = refusedIncludeNames(error, names)
      if (dropped === undefined) throw error
      if (dropped.length === 0) refused.add('*')
      else for (const name of dropped) refused.add(name)
    }
  }
  return plain()
}
