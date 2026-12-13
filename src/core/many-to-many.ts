/**
 * Many-to-many relations from the manifest (hub RFC-0011, acceptance H-02).
 *
 * A pure pivot table (`product_tag`) has an API but no screen, so the framework leaves it out of
 * the manifest. From the release that carries RFC-0011 on, each resource it links lists the
 * relation under an optional `relations` member instead: the relation name, the related resource
 * and its title field, and the pivot's API path, its two keys, the largest page size the list APIs
 * accept and what this actor may do with links (`list`, `attach`, `detach`).
 *
 * The UI reads the member defensively, like the other v2 extras (`resource-extensions.ts`):
 * - **Absent** (a framework before RFC-0011, or a resource without such a relation): no relations,
 *   and the screens look exactly as before. Deny by default: nothing the manifest doesn't describe
 *   is ever shown.
 * - **Unknown `kind`** (a later server, `hasMany`…): ignored silently, as the RFC asks.
 * - **Malformed entry** (a name, path or key that is not a plain identifier or safe segment, a
 *   page size out of range, a missing capability): dropped with a warning; the rest of the
 *   manifest is used. Pivot paths and keys end up in request URLs and query keys, so they are
 *   validated like resource paths and field names.
 *
 * The types mirror the framework's contract (`ResourceRelationDescriptor`, `PivotDescriptor`,
 * `PivotCapabilities` from `@strutvane/framework/contracts`, RFC-0011 §1). They were declared here
 * while this package peered on framework `^0.4.0`, whose contracts didn't have them; framework 0.5
 * exports them, and these local copies describe the shape this module hands on after validating an
 * untrusted manifest, so they stay until a separate change switches to the framework's types.
 *
 * @module
 */
import type { Problem, ResourceDescriptor, ResourceManifest } from '@strutvane/framework/contracts'
import { FIELD_NAME_PATTERN } from './filter-builder.ts'
import { isIntegerField } from './form-values.ts'
import { extrasOf } from './resource-extensions.ts'

/** What the actor may do with the links of a many-to-many relation (RFC-0011 §1). */
export interface ManyToManyCapabilities {
  /** List the links (`GET /api/<pivot>?filter[<foreignKey>][eq]=<id>`). */
  readonly list: boolean
  /** Add a link (`POST /api/<pivot>` with both keys). */
  readonly attach: boolean
  /** Remove a link (`DELETE /api/<pivot>/<pivot row id>`). */
  readonly detach: boolean
}

/** The pure pivot resource that stores the links (RFC-0011 §1). */
export interface ManyToManyPivot {
  /** API path of the pivot resource, e.g. `"product-tag"` (no surrounding slashes). */
  readonly path: string
  /** Pivot field holding THIS record's id, e.g. `"product_id"`. */
  readonly foreignKey: string
  /** Pivot field holding the RELATED record's id, e.g. `"tag_id"`. */
  readonly relatedKey: string
  /** The largest `page[size]` the app's list APIs accept (1–100). */
  readonly maxPerPage: number
  readonly capabilities: ManyToManyCapabilities
}

/**
 * One many-to-many relation of a resource, as the UI uses it (RFC-0011 §1).
 *
 * @example
 * const tags: ManyToManyRelation = {
 *   name: 'tags', kind: 'manyToMany', label: 'Tags', target: 'Tag', titleField: 'name',
 *   pivot: { path: 'product-tag', foreignKey: 'product_id', relatedKey: 'tag_id', maxPerPage: 100,
 *            capabilities: { list: true, attach: true, detach: true } },
 * }
 */
export interface ManyToManyRelation {
  /** The relation's name, e.g. `"tags"` (a plain identifier). */
  readonly name: string
  readonly kind: 'manyToMany'
  /** Human label, e.g. `"Tags"`: the section's title. */
  readonly label: string
  /** The related resource's name, e.g. `"Tag"`. */
  readonly target: string
  /** The related resource's title field, e.g. `"name"`. */
  readonly titleField: string
  readonly pivot: ManyToManyPivot
}

type Rec = Readonly<Record<string, unknown>>
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v)

/** The relation kinds this UI renders. Any other kind is a later server's: ignored, no warning. */
const KNOWN_KINDS: ReadonlySet<string> = new Set(['manyToMany'])

/** Longest label accepted (a section title, not a paragraph). */
const MAX_LABEL = 200

/**
 * Whether `path` is safe to put in a request URL: plain segments, no `.`/`..` (the same rule as a
 * resource path in `manifest-client.ts`), so a pivot path can never escape the API base.
 */
export function isSafeApiPath(path: string): boolean {
  return (
    /^\/?[A-Za-z0-9][A-Za-z0-9._~/-]*$/.test(path) &&
    !path.split('/').some((segment) => segment === '.' || segment === '..')
  )
}

/** One entry, validated; a string says why it was dropped, `undefined` means "ignore silently". */
function parseRelation(raw: unknown): ManyToManyRelation | string | undefined {
  if (!isRec(raw)) return 'is not an object'
  const kind = raw['kind']
  if (typeof kind !== 'string') return 'has no kind'
  if (!KNOWN_KINDS.has(kind)) return undefined
  const { name, label, target, titleField, pivot } = raw
  if (typeof name !== 'string' || !FIELD_NAME_PATTERN.test(name))
    return 'name is not a plain identifier'
  if (typeof label !== 'string' || label.trim() === '' || label.length > MAX_LABEL)
    return 'label is missing'
  if (typeof target !== 'string' || target === '') return 'target is missing'
  if (typeof titleField !== 'string' || !FIELD_NAME_PATTERN.test(titleField))
    return 'titleField is not a plain identifier'
  if (!isRec(pivot)) return 'pivot is not an object'
  const { path, foreignKey, relatedKey, maxPerPage, capabilities } = pivot
  if (typeof path !== 'string' || !isSafeApiPath(path)) return 'pivot.path is not a safe path'
  if (typeof foreignKey !== 'string' || !FIELD_NAME_PATTERN.test(foreignKey))
    return 'pivot.foreignKey is not a plain identifier'
  if (typeof relatedKey !== 'string' || !FIELD_NAME_PATTERN.test(relatedKey))
    return 'pivot.relatedKey is not a plain identifier'
  // One column can't hold both ends of a link (RFC-0011 §2, rule 4).
  if (foreignKey === relatedKey) return 'pivot.foreignKey and pivot.relatedKey are the same field'
  if (
    typeof maxPerPage !== 'number' ||
    !Number.isInteger(maxPerPage) ||
    maxPerPage < 1 ||
    maxPerPage > 100
  )
    return 'pivot.maxPerPage is not a whole number from 1 to 100'
  if (!isRec(capabilities)) return 'pivot.capabilities is not an object'
  const { list, attach, detach } = capabilities
  if (typeof list !== 'boolean' || typeof attach !== 'boolean' || typeof detach !== 'boolean')
    return 'pivot.capabilities needs list, attach and detach as booleans'
  return {
    name,
    kind: 'manyToMany',
    label,
    target,
    titleField,
    pivot: {
      path: path.replace(/^\/+|\/+$/g, ''),
      foreignKey,
      relatedKey,
      maxPerPage,
      capabilities: { list, attach, detach },
    },
  }
}

/**
 * Validate a resource's raw `relations` member. Never throws: an absent member is no relations; a
 * malformed entry is dropped and reported through `warn` (with `at`, its location); an entry of an
 * unknown kind is ignored silently; a second entry with the same name is dropped.
 *
 * @example
 * parseManyToManyRelations(raw['relations'], '$.resources[0]', (w) => warnings.push(w))
 */
export function parseManyToManyRelations(
  value: unknown,
  at: string,
  warn: (warning: string) => void,
): readonly ManyToManyRelation[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) {
    warn(`${at}.relations is not an array; ignored`)
    return []
  }
  const relations: ManyToManyRelation[] = []
  const names = new Set<string>()
  value.forEach((raw: unknown, index) => {
    const parsed = parseRelation(raw)
    if (parsed === undefined) return
    if (typeof parsed === 'string') {
      warn(`${at}.relations[${index}] ${parsed}; ignored`)
      return
    }
    if (names.has(parsed.name)) {
      warn(`${at}.relations[${index}] repeats the relation "${parsed.name}"; ignored`)
      return
    }
    names.add(parsed.name)
    relations.push(parsed)
  })
  return relations
}

/**
 * The validated relations `parseManifest` attached to a descriptor (none for a plain contract
 * descriptor, or a manifest from a framework without RFC-0011).
 *
 * @example
 * manyToManyRelationsOf(products).map((r) => r.name) // ['tags']
 */
export function manyToManyRelationsOf(resource: ResourceDescriptor): readonly ManyToManyRelation[] {
  return extrasOf(resource).manyToMany ?? []
}

/** A relation section a screen can show: the relation and its related resource. */
export interface LinkSection {
  readonly relation: ManyToManyRelation
  readonly target: ResourceDescriptor
}

/**
 * The link sections of a record's detail and edit screens (RFC-0011 §3): every many-to-many
 * relation whose target is in the manifest and whose links the actor may list. The title field
 * must be one of the target's fields (or `id`); otherwise the records are titled by id, so a field
 * the manifest doesn't describe is never read. Deny by default: anything else shows nothing.
 *
 * @example
 * linkSections(products, manifest) // [{ relation: tags, target: tagResource }]
 */
export function linkSections(
  resource: ResourceDescriptor,
  manifest: Pick<ResourceManifest, 'resources'>,
): LinkSection[] {
  const sections: LinkSection[] = []
  for (const relation of manyToManyRelationsOf(resource)) {
    if (!relation.pivot.capabilities.list) continue
    const target = manifest.resources.find((r) => r.name === relation.target)
    if (target === undefined) continue
    const titled =
      relation.titleField === 'id' || target.fields.some((f) => f.name === relation.titleField)
    sections.push({ relation: titled ? relation : { ...relation, titleField: 'id' }, target })
  }
  return sections
}

/**
 * A record id as the API expects it in a pivot key (RFC-0011 §1, "Key types"): in the JSON type
 * of the linked resource's own `id` field. An integer id (`type: "id"` with an integer schema)
 * goes as a number, anything else (`uuid`, `ulid`, text) as text. The UI keeps ids as strings
 * (`ApiRecord.id`), and a key sent as text where the column is an integer is refused (422).
 *
 * @example
 * linkKeyValue(products, '12') // 12 (integer ids)
 * linkKeyValue(documents, '01J…') // '01J…' (ulid ids)
 */
export function linkKeyValue(resource: ResourceDescriptor, id: string): string | number {
  const idField = resource.fields.find((f) => f.name === 'id')
  if (idField === undefined || !isIntegerField(idField) || !/^-?\d+$/.test(id)) return id
  const value = Number(id)
  // Beyond 2^53 a number would change the id; text lets the server refuse it rather than
  // silently linking another record.
  return Number.isSafeInteger(value) ? value : id
}

/** Issue codes that mean "this pair is already linked" (RFC-0011 §3a; H-04's combined issue). */
const DUPLICATE_ISSUES: ReadonlySet<string> = new Set(['unique', 'unique_combination'])

/**
 * The ui catalog key for a failed link request (RFC-0011 §3a), by the problem's stable code and
 * issues, or `undefined` for anything else (the caller then shows the standard banner text):
 * - 422 `validation_failed` with a `unique` / `unique_combination` issue, or a 409 `conflict`
 *   (a unique violation the engine reports without columns): already linked;
 * - 422 with a `not_found` issue: the picked record no longer exists or is not visible;
 * - 403 `forbidden`: the actor may not change these links;
 * - 404 `not_found`: the link to remove is already gone.
 *
 * @example
 * linkProblemKey({ status: 422, code: 'validation_failed', issues: [{ code: 'unique_combination', … }], … })
 * // 'ui.links.duplicate'
 */
export function linkProblemKey(problem: Problem): string | undefined {
  const issues = Array.isArray(problem.issues) ? problem.issues : []
  if (problem.status === 422 && problem.code === 'validation_failed') {
    if (issues.some((issue) => DUPLICATE_ISSUES.has(issue.code))) return 'ui.links.duplicate'
    if (issues.some((issue) => issue.code === 'not_found')) return 'ui.links.targetMissing'
    return undefined
  }
  if (problem.status === 409 && problem.code === 'conflict') return 'ui.links.duplicate'
  if (problem.status === 403) return 'ui.links.forbidden'
  if (problem.status === 404) return 'ui.links.gone'
  return undefined
}
