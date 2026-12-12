/**
 * `<ManyToManyLinks>`: a record's links of one many-to-many relation, on its detail and edit
 * screens (hub RFC-0011 §3, acceptance H-02: "a product's tags can be neither seen nor changed").
 *
 * Everything goes through the pivot resource's own API, which the manifest describes per actor
 * (`relations[].pivot`); the API still decides every request:
 * - **List** (`pivot.capabilities.list`, required for the section to exist at all):
 *   `GET /api/<pivot>?filter[<foreignKey>][eq]=<id>&page[size]=<n>`, `n ≤ pivot.maxPerPage`, page
 *   by page ("Show more"), with a count when the server gives a total. Links are never read
 *   through `?include=`: its per-parent cap would cut a long list, and an included record has no
 *   pivot row id to remove it by.
 * - **Titles**: the linked records are looked up in batches through the target's own list API
 *   (`filter[id][in]=…`, the relation-label batcher). A record that lookup doesn't return (the
 *   actor's scope hides it) is shown as "hidden record": never dropped, never looked up another
 *   way. A visible record links to its page when the actor may view the target.
 * - **Add** (`attach` and the target's own `list`): a searchable picker over the target's list
 *   API (pages `≤ pivot.maxPerPage`), without the links already shown, then
 *   `POST /api/<pivot>` with both keys in the JSON type of each linked resource's `id` field.
 *   The server settles duplicates (422); the exclusion is a convenience.
 * - **Remove** (`detach`): `DELETE /api/<pivot>/<pivot row id>` after a confirmation whose safe
 *   choice (Cancel) has focus.
 * - Links save at once, apart from the edit form's Save, and the section says so.
 * - **Failures** show in the section by stable code (RFC-0011 §3a, ui catalog keys `ui.links.*`):
 *   already linked (422 `unique` / `unique_combination`, 409 `conflict`), the picked record is
 *   gone or hidden (422 `not_found`), 403 `forbidden`, 404 (link already removed); anything else
 *   the standard banner text. The list then reloads, so the screen matches the server. A 401 asks
 *   the shell to sign in again.
 * - **Writes** carry an idempotency key, kept while the outcome is unknown (offline, 5xx, 429)
 *   so a retry is the same request, and one write at a time.
 * - Every server value (labels, titles) is rendered as React text, never as HTML.
 *
 * @module
 */
import type { ResourceDescriptor } from '@strutvane/framework/contracts'
import { LIST_QUERY_LIMITS } from '@strutvane/framework/contracts'
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query'
import {
  type ChangeEvent,
  type ReactElement,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'
import { createIdempotencyKey } from '../core/ids.ts'
import { clampPageSize, MAX_PAGE } from '../core/list-state.ts'
import {
  type LinkSection,
  linkKeyValue,
  linkProblemKey,
  linkSections,
  type ManyToManyRelation,
} from '../core/many-to-many.ts'
import { isApiProblemError, isUnknownOutcome, problemBannerText } from '../core/problems.ts'
import { recordKey } from '../core/resource-extensions.ts'
import type { ApiRecord } from '../core/types.ts'
import { useStrutvane } from './context.ts'
import { ModalDialog } from './Dialog.tsx'
import { useSkins } from './design-hooks.ts'
import { relationId, useDebouncedValue, useRecordLookup, useTargetOptions } from './relations.ts'
import { Link } from './router.tsx'
import { useToasts } from './toasts.tsx'

/** Props of {@link ManyToManyLinks}. */
export interface ManyToManyLinksProps {
  /** The record's resource (the relation's owner, e.g. Product). */
  readonly resource: ResourceDescriptor
  /** The record whose links are shown. */
  readonly record: ApiRecord
  /** The relation, as `linkSections()` returns it (validated, target in the manifest). */
  readonly relation: ManyToManyRelation
  /** The related resource (e.g. Tag). */
  readonly target: ResourceDescriptor
}

/** Props of {@link RecordLinks}. */
export interface RecordLinksProps {
  readonly resource: ResourceDescriptor
  readonly record: ApiRecord
}

/**
 * Every link section of one record (RFC-0011 §3): one {@link ManyToManyLinks} per relation that
 * `linkSections()` allows. Renders nothing when the manifest describes none (an older framework,
 * or an actor who may not list the links): deny by default.
 *
 * @example
 * <RecordLinks resource={products} record={product} />
 */
export function RecordLinks(props: RecordLinksProps): ReactElement | null {
  const { manifest } = useStrutvane()
  const sections: LinkSection[] = linkSections(props.resource, manifest)
  if (sections.length === 0) return null
  return (
    <>
      {sections.map(({ relation, target }) => (
        <ManyToManyLinks
          key={relation.name}
          resource={props.resource}
          record={props.record}
          relation={relation}
          target={target}
        />
      ))}
    </>
  )
}

/** One stored link: the pivot row's id and the related record's id. */
interface LinkRow {
  readonly linkId: string
  readonly relatedId: string | undefined
}

/** A link the person asked to remove (the confirmation is open). */
interface PendingRemoval {
  readonly linkId: string
  readonly title: string
}

/** The links section of one many-to-many relation of one record. */
export function ManyToManyLinks(props: ManyToManyLinksProps): ReactElement {
  const { resource, record, relation, target } = props
  const { pivot } = relation
  const { api, t, registry, locale, onUnauthenticated } = useStrutvane()
  const { Button, Alert, Input, Select } = useSkins()
  const toasts = useToasts()
  const queryClient = useQueryClient()
  const headingId = useId()
  const searchId = useId()
  const pickerId = useId()
  const [error, setError] = useState<string | undefined>()
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)
  const keys = useRef(new Map<string, string>())
  const [pending, setPending] = useState<PendingRemoval | undefined>()
  const cancelRemove = useRef<HTMLButtonElement>(null)

  const ownerKey = linkKeyValue(resource, record.id)
  const pageSize = clampPageSize(LIST_QUERY_LIMITS.defaultPageSize, pivot.maxPerPage)
  const linksKey = ['strutvane', 'links', pivot.path, pivot.foreignKey, record.id] as const
  const links = useInfiniteQuery({
    queryKey: [...linksKey, pageSize],
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) =>
      api.list(
        pivot.path,
        {
          filter: { op: 'eq', field: pivot.foreignKey, value: ownerKey },
          page: { kind: 'offset', size: pageSize, number: pageParam },
        },
        signal,
      ),
    getNextPageParam: (last, _all, page) =>
      last.meta.page.hasMore && page < MAX_PAGE ? page + 1 : undefined,
  })
  const linksUnauthenticated = isApiProblemError(links.error) && links.error.problem.status === 401
  useEffect(() => {
    if (linksUnauthenticated) onUnauthenticated?.()
  }, [linksUnauthenticated, onUnauthenticated])

  const rows = useMemo(() => {
    const seen = new Set<string>()
    const out: LinkRow[] = []
    for (const page of links.data?.pages ?? []) {
      for (const row of page.data) {
        if (seen.has(row.id)) continue // a row can move between pages while paging
        seen.add(row.id)
        out.push({ linkId: row.id, relatedId: relationId(row[pivot.relatedKey]) })
      }
    }
    return out
  }, [links.data, pivot.relatedKey])
  const total = links.data?.pages[0]?.meta.page.total
  const linked = useMemo(
    () => new Set(rows.flatMap((row) => (row.relatedId === undefined ? [] : [row.relatedId]))),
    [rows],
  )

  const canAttach = pivot.capabilities.attach && target.capabilities.list
  const canDetach = pivot.capabilities.detach
  const label = relation.label

  /** The failure text: what was tried, then why, by stable code (RFC-0011 §3a). */
  const failure = (fallbackKey: string, cause: unknown): string => {
    const fallback = t(fallbackKey)
    if (!isApiProblemError(cause)) return fallback
    if (cause.problem.status === 401) onUnauthenticated?.()
    const key = linkProblemKey(cause.problem)
    return `${fallback} ${key === undefined ? problemBannerText(cause.problem, registry.messages, locale) : t(key)}`
  }

  /** Run one write at a time, then reload the links whatever the outcome. */
  const write = async (
    actionKey: string,
    run: (idempotencyKey: string) => Promise<void>,
    fallbackKey: string,
  ): Promise<boolean> => {
    if (inFlight.current) return false
    inFlight.current = true
    setBusy(true)
    setError(undefined)
    const key = keys.current.get(actionKey) ?? createIdempotencyKey()
    keys.current.set(actionKey, key)
    try {
      await run(key)
      keys.current.delete(actionKey)
      return true
    } catch (cause) {
      if (!(isApiProblemError(cause) && isUnknownOutcome(cause.problem)))
        keys.current.delete(actionKey)
      setError(failure(fallbackKey, cause))
      return false
    } finally {
      inFlight.current = false
      setBusy(false)
      await queryClient.invalidateQueries({ queryKey: linksKey })
    }
  }

  const attach = async (relatedId: string, title: string) => {
    const done = await write(
      `attach:${relatedId}`,
      async (idempotencyKey) => {
        await api.create(
          pivot.path,
          {
            [pivot.foreignKey]: ownerKey,
            [pivot.relatedKey]: linkKeyValue(target, relatedId),
          },
          { idempotencyKey },
        )
      },
      'ui.links.addFailed',
    )
    if (done) toasts?.show({ message: t('ui.links.added', { title }), tone: 'success' })
    return done
  }

  const detach = async (removal: PendingRemoval) => {
    setPending(undefined)
    const done = await write(
      `detach:${removal.linkId}`,
      async (idempotencyKey) => {
        await api.delete(pivot.path, removal.linkId, { idempotencyKey })
      },
      'ui.links.removeFailed',
    )
    if (done)
      toasts?.show({ message: t('ui.links.removed', { title: removal.title }), tone: 'success' })
  }

  return (
    // Not a landmark: its heading may repeat a related list's ("Tags"), and landmark names must be
    // unique (axe `landmark-unique`). The heading names the section for screen-reader navigation.
    <div
      aria-busy={busy || links.isFetching || undefined}
      data-sv-part="links"
      data-sv-relation={relation.name}
    >
      <h2 id={headingId}>{label}</h2>
      {canAttach || canDetach ? <p data-sv-part="links-note">{t('ui.links.saveNote')}</p> : null}
      {error ? (
        <Alert tone="danger" role="alert">
          {error}
        </Alert>
      ) : null}
      {links.isPending ? (
        <p aria-live="polite">{t('ui.links.loading', { relation: label })}</p>
      ) : links.isError && rows.length === 0 ? (
        <p role="alert">
          {isApiProblemError(links.error)
            ? `${t('ui.links.loadFailed', { relation: label })} ${problemBannerText(links.error.problem, registry.messages, locale)}`
            : t('ui.links.loadFailed', { relation: label })}
        </p>
      ) : rows.length === 0 ? (
        <p data-sv-part="links-empty">{t('ui.links.empty', { relation: label.toLowerCase() })}</p>
      ) : (
        <>
          {total === undefined ? null : (
            <p data-sv-part="links-count">{t('ui.links.count', { count: total })}</p>
          )}
          <ul aria-labelledby={headingId} data-sv-part="links-list">
            {rows.map((row) => (
              <LinkItem
                key={row.linkId}
                row={row}
                relation={relation}
                target={target}
                canDetach={canDetach}
                busy={busy}
                onRemove={(title) => setPending({ linkId: row.linkId, title })}
              />
            ))}
          </ul>
        </>
      )}
      {links.hasNextPage ? (
        <Button
          size="sm"
          disabled={links.isFetchingNextPage}
          onClick={() => void links.fetchNextPage()}
        >
          {links.isFetchingNextPage
            ? t('ui.links.loading', { relation: label })
            : t('ui.links.showMore')}
        </Button>
      ) : null}
      {canAttach && !links.isPending ? (
        <LinkPicker
          relation={relation}
          target={target}
          linked={linked}
          busy={busy}
          searchId={searchId}
          pickerId={pickerId}
          onAttach={attach}
          components={{ Button, Input, Select }}
        />
      ) : null}
      {pending ? (
        <ModalDialog
          role="alertdialog"
          title={t('ui.links.confirmTitle', { title: pending.title, relation: label })}
          description={t('ui.links.confirmBody', { title: pending.title })}
          onClose={() => setPending(undefined)}
          initialFocus={cancelRemove}
          size="sm"
          footer={
            <>
              <Button ref={cancelRemove} onClick={() => setPending(undefined)}>
                {t('ui.links.cancel')}
              </Button>
              <Button variant="danger" disabled={busy} onClick={() => void detach(pending)}>
                {t('ui.links.confirm')}
              </Button>
            </>
          }
        />
      ) : null}
    </div>
  )
}

/** One linked record: its title (or "hidden record"), a link to it, and Remove. */
function LinkItem(props: {
  readonly row: LinkRow
  readonly relation: ManyToManyRelation
  readonly target: ResourceDescriptor
  readonly canDetach: boolean
  readonly busy: boolean
  readonly onRemove: (title: string) => void
}): ReactElement {
  const { row, relation, target } = props
  const { t } = useStrutvane()
  const { Button } = useSkins()
  const lookup = useRecordLookup(target, row.relatedId)
  const found = lookup.record ?? undefined
  const hidden = row.relatedId === undefined || lookup.record === null || lookup.isError
  const title = found
    ? linkedTitle(relation, found)
    : hidden
      ? t('ui.links.hidden')
      : t('ui.app.loading')
  const text = <span data-sv-part={hidden ? 'link-hidden' : 'link-title'}>{title}</span>
  return (
    <li data-sv-part="link">
      {found && target.capabilities.view ? (
        <Link
          to={`/${target.path}/${encodeURIComponent(recordKey(target, found))}`}
          data-sv-part="related-link"
        >
          {text}
        </Link>
      ) : (
        text
      )}
      {props.canDetach ? (
        <Button
          size="sm"
          variant="danger"
          disabled={props.busy || (!found && !hidden)}
          aria-label={t('ui.links.removeNamed', { title, relation: relation.label })}
          onClick={() => props.onRemove(title)}
        >
          {t('ui.links.remove')}
        </Button>
      ) : null}
    </li>
  )
}

/** The title of a linked record by the relation's title field, else its id. */
function linkedTitle(relation: ManyToManyRelation, record: ApiRecord): string {
  const value = record[relation.titleField]
  return typeof value === 'string' || typeof value === 'number' ? String(value) : record.id
}

/** The "add a link" picker: search the target's list API, choose, Add. */
function LinkPicker(props: {
  readonly relation: ManyToManyRelation
  readonly target: ResourceDescriptor
  readonly linked: ReadonlySet<string>
  readonly busy: boolean
  readonly searchId: string
  readonly pickerId: string
  readonly onAttach: (relatedId: string, title: string) => Promise<boolean>
  readonly components: Pick<ReturnType<typeof useSkins>, 'Button' | 'Input' | 'Select'>
}): ReactElement {
  const { relation, target } = props
  const { Button, Input, Select } = props.components
  const { t } = useStrutvane()
  const [search, setSearch] = useState('')
  const [chosen, setChosen] = useState('')
  const debounced = useDebouncedValue(search, 250)
  const options = useTargetOptions(target, debounced, relation.pivot.maxPerPage)
  const choices = options.options.filter((option) => !props.linked.has(option.value))
  const picked = choices.find((option) => option.value === chosen)
  return (
    <div data-sv-part="link-picker">
      {options.searchable ? (
        <Input
          id={props.searchId}
          type="search"
          aria-label={t('ui.links.search', { resource: target.pluralLabel })}
          aria-controls={props.pickerId}
          value={search}
          onChange={(e: ChangeEvent<HTMLInputElement>) => setSearch(e.target.value)}
        />
      ) : null}
      <Select
        id={props.pickerId}
        aria-label={t('ui.links.picker', { relation: relation.label })}
        value={picked ? picked.value : ''}
        aria-busy={options.isLoading || undefined}
        onChange={(e: ChangeEvent<HTMLSelectElement>) => setChosen(e.target.value)}
      >
        <option value="">
          {options.isLoading ? t('ui.form.relationLoading') : t('ui.links.pick')}
        </option>
        {choices.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
      {options.hasMore ? (
        <Button size="sm" onClick={options.loadMore} disabled={options.isLoadingMore}>
          {options.isLoadingMore ? t('ui.form.relationLoading') : t('ui.form.loadMore')}
        </Button>
      ) : null}
      <Button
        variant="primary"
        size="sm"
        disabled={props.busy || picked === undefined}
        onClick={() => {
          if (picked === undefined) return
          void props.onAttach(picked.value, picked.label).then((done) => {
            if (done) setChosen('')
          })
        }}
      >
        {props.busy ? t('ui.links.adding') : t('ui.links.add')}
      </Button>
    </div>
  )
}
