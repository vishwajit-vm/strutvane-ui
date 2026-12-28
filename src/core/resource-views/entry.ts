/**
 * The check a board or calendar entry must pass against **this actor's** resource descriptor
 * before anything is drawn or requested (hub RFC-0037 §4.6, fail closed).
 *
 * The entry comes from an add-on and the descriptor from the framework's per-actor manifest. They
 * can disagree: a policy may hide a field from some actors (`readableFields`), the resource may be
 * missing for this actor, a migration may have renamed a column. Drawing anyway would send list
 * requests the API answers with 422 `unknown_field`, or offer a drag the API refuses. So:
 *
 * - **Readable:** the resource is in the manifest and listable (`capabilities.list`); the entry's
 *   `titleField`, `cardFields`, `groupBy`, `position` (board) or `start`, `end` (calendar) are all
 *   among its fields, and every `sort` key names a sortable field; a board's lanes are a subset of
 *   its `groupBy` field's `enumValues`. Otherwise: "not available", and no request is sent.
 * - **Typed:** every column a move writes has the type the move writes: `groupBy` is an `enum`,
 *   an `integer` position is an `integer`/`bigInteger` column and a `double` one a `float`/
 *   `decimal` column, a calendar's `start`/`end` are `date` columns when `allDay` and
 *   `datetime`/`timestamp` columns otherwise. An entry that names the wrong column (a stale or
 *   buggy entry pointing `position` at `discount`) would otherwise write positions into business
 *   data the server accepts as fillable; it is "not available" instead.
 * - **Movable:** a drag is offered only when the entry says `movable`, the resource's
 *   `capabilities.update` is true and no column a move writes is `readOnly` or `writeOnce`.
 *   Otherwise the screen is read-only (no drag, no "Move to…" menu).
 *
 * The server still decides every request (its policy, fillable, validation); this check only
 * keeps the UI from offering what it already knows will fail, and from leaking nothing at all
 * when the descriptor and the entry don't match.
 *
 * @module
 */
import type {
  FieldDescriptor,
  ResourceDescriptor,
  ResourceManifest,
} from '@strutvane/framework/contracts'
import { moveColumns } from './moves.ts'
import type { ResourceViewScreen } from './screens.ts'

/** Why an entry can't be drawn (for a warning in development; the screen only says "not available"). */
export type ResourceViewProblem =
  | { readonly kind: 'no_resource' }
  | { readonly kind: 'not_listable' }
  | { readonly kind: 'unknown_field'; readonly field: string }
  | { readonly kind: 'not_sortable'; readonly field: string }
  | { readonly kind: 'not_enum'; readonly field: string }
  | { readonly kind: 'unknown_lane'; readonly value: string }
  | { readonly kind: 'wrong_type'; readonly field: string }

/** The result of {@link checkResourceView}. */
export type ResourceViewCheck =
  | {
      readonly ok: true
      /** The descriptor: requests use ITS `path`, never anything from the entry. */
      readonly resource: ResourceDescriptor
      /** Whether drags (and the single-pointer alternatives) are offered. */
      readonly movable: boolean
    }
  | { readonly ok: false; readonly problem: ResourceViewProblem }

/** The columns an entry reads (what its list requests name in `fields=` and filters). */
function readColumns(screen: ResourceViewScreen): string[] {
  const shared = [screen.titleField, ...screen.cardFields]
  if (screen.type === 'resource-board')
    return [screen.groupBy, ...(screen.position !== undefined ? [screen.position] : []), ...shared]
  return [screen.start, ...(screen.end !== undefined ? [screen.end] : []), ...shared]
}

/** The fields a list request sorts by (`sort=`), without the `-` of a descending key. */
function sortColumns(screen: ResourceViewScreen): string[] {
  if (screen.type === 'resource-board')
    return screen.sort.map((key) => (key.startsWith('-') ? key.slice(1) : key))
  return [screen.start, screen.primaryKey]
}

/** The field types a column a move writes must have (RFC-0037 §4.1, §4.6). */
function writeTypes(screen: ResourceViewScreen): readonly (readonly [string, readonly string[]])[] {
  if (screen.type === 'resource-board') {
    const position: readonly string[] =
      screen.positionKind === 'integer' ? ['integer', 'bigInteger'] : ['float', 'decimal']
    return [
      [screen.groupBy, ['enum']],
      ...(screen.position !== undefined ? [[screen.position, position] as const] : []),
    ]
  }
  const time: readonly string[] = screen.allDay ? ['date'] : ['datetime', 'timestamp']
  return [[screen.start, time], ...(screen.end !== undefined ? [[screen.end, time] as const] : [])]
}

/**
 * Check an entry against this actor's manifest.
 *
 * The primary key is not required to be a descriptor field (the API always returns a row's key,
 * and generated resources don't list `id` as a field); it is only used as a sort tie-breaker,
 * which the list API accepts for the key.
 *
 * @example
 * const check = checkResourceView(screen, manifest)
 * if (!check.ok) return <NotAvailable />
 */
export function checkResourceView(
  screen: ResourceViewScreen,
  manifest: Pick<ResourceManifest, 'resources'>,
): ResourceViewCheck {
  const resource = manifest.resources.find((r) => r.name === screen.resource)
  if (resource === undefined) return { ok: false, problem: { kind: 'no_resource' } }
  if (!resource.capabilities.list) return { ok: false, problem: { kind: 'not_listable' } }
  const fields = new Map<string, FieldDescriptor>(resource.fields.map((f) => [f.name, f]))
  for (const name of readColumns(screen))
    if (!fields.has(name)) return { ok: false, problem: { kind: 'unknown_field', field: name } }
  for (const name of sortColumns(screen)) {
    if (name === screen.primaryKey && !fields.has(name)) continue
    const field = fields.get(name)
    if (field === undefined) return { ok: false, problem: { kind: 'unknown_field', field: name } }
    if (!field.sortable) return { ok: false, problem: { kind: 'not_sortable', field: name } }
  }
  for (const [name, types] of writeTypes(screen)) {
    const type = fields.get(name)?.type
    if (type === undefined || !types.includes(type))
      return { ok: false, problem: { kind: 'wrong_type', field: name } }
  }
  if (screen.type === 'resource-board') {
    const values = fields.get(screen.groupBy)?.enumValues
    if (values === undefined || values.length === 0)
      return { ok: false, problem: { kind: 'not_enum', field: screen.groupBy } }
    for (const lane of screen.lanes)
      if (!values.includes(lane.value))
        return { ok: false, problem: { kind: 'unknown_lane', value: lane.value } }
  }
  const writable = [...moveColumns(screen)].every((name) => {
    const field = fields.get(name)
    return field !== undefined && !field.readOnly && !field.writeOnce
  })
  return { ok: true, resource, movable: screen.movable && resource.capabilities.update && writable }
}
