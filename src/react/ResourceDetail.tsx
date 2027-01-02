/**
 * `<ResourceDetail>`: the detail page of one record, built from its descriptor.
 *
 * - Every readable field of the manifest is shown as a description list, rendered with the same
 *   registry cells as the list (so overrides apply here too). Fields the actor may not read are not
 *   in the manifest, so they never appear.
 * - Related records (acceptance 2026-12-01 F-19): every resource whose belongsTo points at this
 *   one (an explicit `hasMany` field, or derived from the child's own belongsTo field, because
 *   the framework's manifest describes foreign keys but no hasMany fields) gets a related list
 *   under the record (`filter[<fk>][eq]=<id>`), when its foreign key is filterable with `eq` and
 *   the actor may list it; permission-aware like every list.
 * - Many-to-many links (RFC-0011, `ManyToManyLinks.tsx`): a section per relation the manifest
 *   describes for this actor, listing the linked records and, when allowed, adding and removing
 *   links through the pivot's own API. Nothing when the manifest describes none.
 * - belongsTo values link to the related record's page when the actor may view that resource.
 *   Their titles come with the record (`?include=`, when the transport and the server allow it;
 *   `core/record-includes.ts`), so a record with four foreign keys costs one request, not five
 *   (issue #60). What isn't embedded is looked up through the batched, cached title lookups, and
 *   the record itself is cached for the related lists that point back at it.
 * - Edit and Delete appear only when the manifest allows them; the API still enforces every rule.
 *   Delete runs the shared flow (confirm, type-to-confirm when permanent, Undo when soft).
 * - The record is addressed by its URL key: a slug for resources with a route key (decision #55).
 * - Failures: a 404 (missing, or not visible to this actor) and a 403 render a clear message, any
 *   other problem the standard banner. 5xx details are never shown.
 *
 * @module
 */
import type {
  FieldDescriptor,
  ResourceDescriptor,
  ResourceManifest,
} from '@strutvane/framework/contracts'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { type ReactElement, type ReactNode, useEffect, useId } from 'react'
import { isApiProblemError, problemBannerText } from '../core/problems.ts'
import { loadRecordWithIncludes } from '../core/record-includes.ts'
import { resolveCell } from '../core/registry.ts'
import type { ApiRecord } from '../core/types.ts'
import { COLLECTION_RELATION_TYPES } from '../core/validation.ts'
import { CellFallback } from './cells.tsx'
import { useStrutvane } from './context.ts'
import { useIllustrations, useSkins } from './design-hooks.ts'
import { useDocumentTitle } from './document-title.ts'
import { RecordLinks } from './ManyToManyLinks.tsx'
import { type Crumb, PageHeading } from './PageHeading.tsx'
import { RenderBoundary } from './RenderBoundary.tsx'
import { ResourceList } from './ResourceList.tsx'
import { recordTitle, relationId, seedRelationTitles } from './relations.ts'
import { Link } from './router.tsx'
import { useDeleteRecord } from './useDeleteRecord.tsx'

/** Props of {@link ResourceDetail}. */
export interface ResourceDetailProps {
  readonly resource: ResourceDescriptor
  /** The record's URL key: its route key value (such as a slug), else its id. */
  readonly recordId: string
  /** Shows an Edit button (when the actor may update). */
  readonly onEdit?: (record: ApiRecord) => void
  /** Shows a Delete button (when the actor may delete); the shared confirm flow runs first. */
  readonly deletable?: boolean
  readonly onDeleted?: (record: ApiRecord) => void
  /** Open a related record (from a related list). */
  readonly onOpenRelated?: (resource: ResourceDescriptor, record: ApiRecord) => void
  /** Breadcrumbs before the record's own title (the shell passes Home › Posts). */
  readonly breadcrumbs?: readonly Crumb[]
  /** The parent page, for the Back control. */
  readonly parent?: { readonly to: string; readonly label: string }
}

/** Fields shown in the description list (relations are rendered as related lists instead). */
export function detailFields(resource: ResourceDescriptor): FieldDescriptor[] {
  return resource.fields.filter(
    (f) => !COLLECTION_RELATION_TYPES.has(f.type) && f.type !== 'password',
  )
}

/** One related list on a detail page. */
export interface RelatedList {
  /** Stable key (child resource + foreign key). */
  readonly key: string
  readonly label: string
  readonly child: ResourceDescriptor
  /** The child's field holding this record's id. */
  readonly foreignKey: string
}

/**
 * The related lists of a resource's detail page: its explicit `hasMany` fields, then every other
 * belongsTo in the manifest that points at it (the inverse, labelled with the child's plural
 * label), without duplicates. Only children the actor may list, whose foreign key accepts `eq`.
 *
 * @example
 * relatedLists(customerResource, manifest) // [{ label: 'Orders', child: orders, foreignKey: 'customer_id' }]
 */
export function relatedLists(
  resource: ResourceDescriptor,
  manifest: Pick<ResourceManifest, 'resources'>,
): RelatedList[] {
  const lists: RelatedList[] = []
  const seen = new Set<string>()
  const add = (
    child: ResourceDescriptor | undefined,
    foreignKey: string | undefined,
    label: string,
  ) => {
    if (!child?.capabilities.list || foreignKey === undefined) return
    const fk = child.fields.find((c) => c.name === foreignKey)
    if (!(fk?.filterOperators ?? []).includes('eq')) return
    const key = `${child.path}:${foreignKey}`
    if (seen.has(key)) return
    seen.add(key)
    // Two lists of the same child (`from_warehouse_id`, `to_warehouse_id`) need distinct names:
    // each is a labelled region, and landmark names must be unique (axe `landmark-unique`).
    const taken = lists.some((l) => l.label === label)
    lists.push({
      key,
      label: taken ? `${label} (${fk?.label ?? foreignKey})` : label,
      child,
      foreignKey,
    })
  }
  for (const f of resource.fields) {
    if (f.type !== 'hasMany' || !f.relation) continue
    const target = f.relation.target
    add(
      manifest.resources.find((r) => r.name === target),
      f.relation.foreignKey,
      f.label,
    )
  }
  for (const child of manifest.resources) {
    for (const f of child.fields) {
      if (f.relation?.kind !== 'belongsTo' || f.relation.target !== resource.name) continue
      // The child's own field is what its list filters on (`filter[customer_id][eq]=12`).
      add(child, f.name, child.pluralLabel)
    }
  }
  return lists
}

/** The detail page for one record. */
export function ResourceDetail(props: ResourceDetailProps): ReactElement {
  const { resource, recordId } = props
  const { api, registry, t, manifest, locale, onUnauthenticated } = useStrutvane()
  const { Button, Card, Alert } = useSkins()
  const { NotFound, Forbidden, Error: ErrorPicture } = useIllustrations()
  const headingId = useId()
  const removal = useDeleteRecord(resource, props.onDeleted)
  // The tab names the kind of record ("Order"), never its title: tab titles stay in the browser
  // history and show in shared screens (see document-title.ts).
  useDocumentTitle(resource.label)
  const queryClient = useQueryClient()
  const record = useQuery({
    queryKey: ['strutvane', 'record', resource.path, recordId],
    enabled: resource.capabilities.view,
    queryFn: async ({ signal }) => {
      const loaded = await loadRecordWithIncludes(api, resource, manifest, recordId, signal)
      seedRelationTitles(queryClient, resource, loaded)
      return loaded.record
    },
    retry: false,
  })
  const status = isApiProblemError(record.error) ? record.error.problem.status : 0
  useEffect(() => {
    if (status === 401) onUnauthenticated?.()
  }, [status, onUnauthenticated])

  if (!resource.capabilities.view)
    return <Notice picture={<Forbidden />} text={t('ui.app.forbidden')} />
  if (record.isPending)
    return <p aria-live="polite">{t('ui.form.loading', { resource: resource.label })}</p>
  if (record.isError) {
    if (status === 404) return <Notice picture={<NotFound />} text={t('ui.app.notFound')} />
    if (status === 403) return <Notice picture={<Forbidden />} text={t('ui.app.forbidden')} />
    return (
      <Notice
        picture={<ErrorPicture />}
        text={
          isApiProblemError(record.error)
            ? problemBannerText(record.error.problem, registry.messages, locale)
            : t('ui.form.loadFailed')
        }
      />
    )
  }
  const data = record.data
  const title = recordTitle(resource, data)
  const related = relatedLists(resource, manifest)

  return (
    <article aria-labelledby={headingId} data-sv-part="detail">
      <PageHeading
        title={title}
        titleId={headingId}
        breadcrumbs={[...(props.breadcrumbs ?? []), { label: title }]}
        {...(props.parent ? { parent: props.parent } : {})}
        actions={
          <>
            {props.onEdit && resource.capabilities.update ? (
              <Button data-sv-shortcut="edit" onClick={() => props.onEdit?.(data)}>
                {t('ui.list.editShort')}
              </Button>
            ) : null}
            {props.deletable && resource.capabilities.delete ? (
              <Button
                variant="danger"
                disabled={removal.busyId !== undefined}
                onClick={() => removal.request(data)}
              >
                {t('ui.list.deleteShort')}
              </Button>
            ) : null}
          </>
        }
      />
      {removal.error ? (
        <Alert tone="danger" role="alert">
          {removal.error}
        </Alert>
      ) : null}
      <Card aria-label={t('ui.detail.fields')}>
        <dl data-sv-part="details">
          {detailFields(resource).map((field) => {
            const Cell = resolveCell(registry, resource, field)
            const cell = (
              <Cell field={field} value={data[field.name]} record={data} resource={resource} />
            )
            const to = relatedRecordPath(field, data[field.name], manifest)
            return (
              <div key={field.name} data-sv-type={field.type}>
                <dt>{field.label}</dt>
                <dd>
                  <RenderBoundary fallback={<CellFallback />} resetKey={data[field.name]}>
                    {to === undefined ? (
                      cell
                    ) : (
                      <Link to={to} data-sv-part="related-link">
                        {cell}
                      </Link>
                    )}
                  </RenderBoundary>
                </dd>
              </div>
            )
          })}
        </dl>
      </Card>
      {/* Many-to-many links (RFC-0011): only what the manifest describes for this actor. */}
      <RecordLinks resource={resource} record={data} />
      {related.map(({ key, label, child, foreignKey }) => {
        return (
          // Not a landmark itself: the embedded list is the "Posts" region (landmark names must be unique).
          <div key={key} data-sv-part="related">
            <h2>{label}</h2>
            <ResourceList
              resource={child}
              embedded
              embeddedLabel={label}
              initialSearch={`filter[${foreignKey}][eq]=${encodeURIComponent(data.id)}`}
              {...(props.onOpenRelated
                ? { onView: (r: ApiRecord) => props.onOpenRelated?.(child, r) }
                : {})}
            />
          </div>
        )
      })}
      {removal.dialog}
    </article>
  )
}

/**
 * The app path of the record a belongsTo value points at (`/customers/12`), or `undefined` when it
 * is not a belongsTo, has no value, or the actor may not view the target resource.
 */
function relatedRecordPath(
  field: FieldDescriptor,
  value: unknown,
  manifest: Pick<ResourceManifest, 'resources'>,
): string | undefined {
  if (field.relation?.kind !== 'belongsTo') return undefined
  const target = manifest.resources.find((r) => r.name === field.relation?.target)
  const id = relationId(value)
  if (!target?.capabilities.view || id === undefined) return undefined
  return `/${target.path}/${encodeURIComponent(id)}`
}

/** A full-page notice (not found, forbidden, failed) with the design's illustration. */
function Notice(props: { readonly picture: ReactNode; readonly text: string }): ReactElement {
  return (
    <div data-sv-part="empty" role="alert">
      {props.picture}
      <p>{props.text}</p>
    </div>
  )
}
