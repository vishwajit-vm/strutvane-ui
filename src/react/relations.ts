/**
 * Data hooks for relation fields (belongsTo picker and cell).
 *
 * - {@link useRelationOptions}: a searchable, paginated option list for the picker. It loads up to
 *   100 records per page (the protocol maximum, lowered to the target's `maxPerPage`) and fetches
 *   more on demand, so a target with thousands of records is fully reachable.
 * - {@link useRelationLabel}: the title of ONE related record, through a per-resource batcher, so a
 *   list of 100 rows costs one request per page of distinct ids, not one per row.
 * - {@link useRelationTitle}: the same lookup with its state (loading, failed, not available), so
 *   the relation cell never shows a bare id as if it were the title (issue #60).
 * - {@link seedRelationTitles}: puts titles the detail page already received with `?include=` into
 *   the same cache, so those relations cost no request at all.
 *
 * Rate limits (issue #60): a title lookup refused with 429 is tried again after the server's
 * `Retry-After` (else 2 s, then 4 s), at most {@link MAX_TITLE_RATE_LIMIT_RETRIES} times and never
 * waiting longer than {@link MAX_TITLE_RETRY_WAIT_MS} at once; then it is reported as failed. Other
 * failures are not retried here (the HTTP client already retries reads on no answer and 5xx).
 *
 * @module
 */
import type { FieldDescriptor, ListQuery, ResourceDescriptor } from '@strutvane/framework/contracts'
import { LIST_QUERY_LIMITS } from '@strutvane/framework/contracts'
import { type QueryClient, useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { clampPageSize, MAX_PAGE } from '../core/list-state.ts'
import { isApiProblemError } from '../core/problems.ts'
import { createRecordBatcher, type RecordBatcher } from '../core/record-batcher.ts'
import type { RecordWithIncludes } from '../core/record-includes.ts'
import { maxPerPage } from '../core/resource-extensions.ts'
import { parseRetryAfter } from '../core/screen-client.ts'
import type { ApiRecord, ResourceApi } from '../core/types.ts'
import { useResource, useStrutvane } from './context.ts'

/** One option of a relation picker. */
export interface RelationOption {
  readonly value: string
  readonly label: string
}

/** The display title of a record of `resource` (falls back to the id). */
export function recordTitle(resource: ResourceDescriptor | undefined, record: ApiRecord): string {
  const title = resource ? record[resource.titleField] : undefined
  return typeof title === 'string' || typeof title === 'number' ? String(title) : record.id
}

/** The related id stored in a relation value: a plain id, or an embedded record (`include`). */
export function relationId(value: unknown): string | undefined {
  if (typeof value === 'string' && value !== '') return value
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (typeof value === 'object' && value !== null && 'id' in value)
    return relationId((value as { id: unknown }).id)
  return undefined
}

/** A value that updates `delay` ms after the input stops changing (search-as-you-type). */
export function useDebouncedValue<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay)
    return () => clearTimeout(timer)
  }, [value, delay])
  return debounced
}

/** Result of {@link useRelationOptions}. */
export interface RelationOptionsResult {
  readonly target: ResourceDescriptor | undefined
  readonly options: readonly RelationOption[]
  readonly isLoading: boolean
  readonly isError: boolean
  readonly hasMore: boolean
  readonly isLoadingMore: boolean
  readonly loadMore: () => void
  /** Whether the target has searchable fields (else the search box is hidden). */
  readonly searchable: boolean
}

const EMPTY: readonly RelationOption[] = []

/** Searchable, paginated options for a relation field's target resource. */
export function useRelationOptions(field: FieldDescriptor, search: string): RelationOptionsResult {
  return useTargetOptions(useResource(field.relation?.target), search)
}

/**
 * Searchable, paginated records of `target` from its own list API, as picker options: the
 * belongsTo picker and the many-to-many "add a link" picker (RFC-0011 §3) share it. Pages never
 * exceed the target's `maxPerPage`, nor `pageCap` when given (a pivot's `maxPerPage`).
 *
 * @example
 * const options = useTargetOptions(tagResource, 'sal', relation.pivot.maxPerPage)
 */
export function useTargetOptions(
  target: ResourceDescriptor | undefined,
  search: string,
  pageCap?: number,
): RelationOptionsResult {
  const { api } = useStrutvane()
  const searchable = target?.fields.some((f) => f.searchable) === true
  const text = searchable ? search.trim() : ''
  const titleField = target?.fields.find((f) => f.name === target.titleField)
  const targetMax = target ? maxPerPage(target) : undefined
  const pageSize = clampPageSize(
    LIST_QUERY_LIMITS.maxPageSize,
    pageCap === undefined ? targetMax : Math.min(pageCap, targetMax ?? pageCap),
  )
  const query = useInfiniteQuery({
    queryKey: ['strutvane', 'relation-options', target?.path, text, pageSize],
    enabled: target !== undefined,
    staleTime: 60_000,
    initialPageParam: 1,
    queryFn: async ({ pageParam, signal }) => {
      if (!target) return { data: [], meta: { page: { size: 0, hasMore: false } } }
      const listQuery: ListQuery = {
        ...(text ? { search: text } : {}),
        // Only sort when the server allows it; an unsortable sort would be rejected.
        ...(titleField?.sortable
          ? { sort: [{ field: titleField.name, direction: 'asc' as const }] }
          : {}),
        // Never more rows than the target allows (its manifest `maxPerPage`), or the API says 422.
        page: { kind: 'offset', size: pageSize, number: pageParam },
      }
      return api.list(target.path, listQuery, signal)
    },
    getNextPageParam: (last, _all, page) =>
      last.meta.page.hasMore && page < MAX_PAGE ? page + 1 : undefined,
  })
  const options = useMemo(() => {
    if (!query.data) return EMPTY
    const seen = new Set<string>()
    const out: RelationOption[] = []
    for (const page of query.data.pages) {
      for (const record of page.data) {
        if (seen.has(record.id)) continue // a record can move between pages while paginating
        seen.add(record.id)
        out.push({ value: record.id, label: recordTitle(target, record) })
      }
    }
    return out
  }, [query.data, target])
  const { fetchNextPage } = query
  return {
    target,
    options,
    isLoading: query.isLoading,
    isError: query.isError,
    hasMore: query.hasNextPage,
    isLoadingMore: query.isFetchingNextPage,
    loadMore: () => void fetchNextPage(),
    searchable,
  }
}

const batchers = new WeakMap<ResourceApi, Map<string, RecordBatcher>>()

function batcherFor(api: ResourceApi, resource: ResourceDescriptor): RecordBatcher {
  let perApi = batchers.get(api)
  if (!perApi) {
    perApi = new Map()
    batchers.set(api, perApi)
  }
  let batcher = perApi.get(resource.path)
  if (!batcher) {
    batcher = createRecordBatcher(api, resource)
    perApi.set(resource.path, batcher)
  }
  return batcher
}

/** How many times a title lookup refused with 429 is tried again before it shows as failed. */
export const MAX_TITLE_RATE_LIMIT_RETRIES = 2

/** The longest single wait before such a retry (30 s), whatever `Retry-After` asks. */
export const MAX_TITLE_RETRY_WAIT_MS = 30_000

/**
 * The wait before rate-limit retry number `attempt` (0-based) of a title lookup: the 429's
 * `Retry-After`, else 2 s doubled per attempt; never under 1 s (a `Retry-After: 0` must not become
 * a request loop), never over {@link MAX_TITLE_RETRY_WAIT_MS}.
 *
 * @example
 * titleRetryWait(0, undefined) // 2000
 * titleRetryWait(1, '90') // 30000
 */
export function titleRetryWait(attempt: number, retryAfter: string | undefined): number {
  const asked = parseRetryAfter(retryAfter ?? null)
  const wait = asked ?? 2_000 * 2 ** attempt
  return Math.min(Math.max(wait, 1_000), MAX_TITLE_RETRY_WAIT_MS)
}

/** The cache key of one related record, shared by every title lookup and by the detail page. */
export function relationTitleKey(
  path: string | undefined,
  id: string | undefined,
): readonly ['strutvane', 'relation-label', string | undefined, string | undefined] {
  return ['strutvane', 'relation-label', path, id]
}

function isRateLimited(error: unknown): boolean {
  return isApiProblemError(error) && error.problem.status === 429
}

/**
 * The query options every lookup of one related record uses (same key, same retry rule), so the
 * label, the record lookup and the relation cell share one request and one cache entry.
 */
function titleQuery(
  api: ResourceApi,
  target: ResourceDescriptor | undefined,
  id: string | undefined,
) {
  return {
    queryKey: relationTitleKey(target?.path, id),
    staleTime: 60_000,
    queryFn: async (): Promise<ApiRecord | null> => {
      if (!target || id === undefined) return null
      return (await batcherFor(api, target).load(id)) ?? null
    },
    // Only a rate limit is retried here, a bounded number of times (see the module comment).
    retry: (failureCount: number, error: unknown) =>
      failureCount < MAX_TITLE_RATE_LIMIT_RETRIES && isRateLimited(error),
    retryDelay: (attempt: number, error: unknown) =>
      titleRetryWait(attempt, isApiProblemError(error) ? error.retryAfter : undefined),
  }
}

/** What {@link useRecordLookup} knows about one record. */
export interface RecordLookup {
  /** The record; `null` when the server didn't return it (deleted, or hidden from this actor). */
  readonly record: ApiRecord | null | undefined
  readonly isLoading: boolean
  readonly isError: boolean
}

/**
 * One record of `target` by id, through the same per-resource batcher (and cache) as relation
 * labels: `filter[id][in]=…` when the target allows it. A record the target's API doesn't return
 * is `null`, never looked up another way (RFC-0011 §3: shown as "hidden record").
 *
 * @example
 * const { record } = useRecordLookup(tagResource, '7')
 */
export function useRecordLookup(
  target: ResourceDescriptor | undefined,
  id: string | undefined,
): RecordLookup {
  const { api } = useStrutvane()
  const query = useQuery({
    ...titleQuery(api, target, id),
    enabled: target !== undefined && id !== undefined,
  })
  return { record: query.data, isLoading: query.isLoading, isError: query.isError }
}

/**
 * The state of one relation title (see {@link useRelationTitle}):
 * - `none`: the value holds no id (the cell shows the empty marker);
 * - `ready`: `label` is the related record's title;
 * - `loading`: still asking (also while waiting out a rate limit);
 * - `missing`: the server didn't return the record (deleted, or hidden from this actor);
 * - `failed`: the lookup failed (rate limit, network, server error) and gave up.
 */
export type RelationTitle =
  | { readonly status: 'none' }
  | { readonly status: 'ready'; readonly id: string; readonly label: string }
  | { readonly status: 'loading' | 'missing' | 'failed'; readonly id: string }

/**
 * The title of the record a relation value points to, with its state, so a screen can say
 * "couldn't load" instead of showing the id as if it were the title (issue #60). An embedded
 * record is used directly; a bare id is looked up (batched, cached, shared with
 * {@link useRelationLabel}).
 *
 * @example
 * const title = useRelationTitle(doctorField, record.doctor_id)
 * if (title.status === 'failed') … // "#4361 (name could not load)"
 */
export function useRelationTitle(field: FieldDescriptor, value: unknown): RelationTitle {
  const { api } = useStrutvane()
  const target = useResource(field.relation?.target)
  const id = relationId(value)
  const embedded = typeof value === 'object' && value !== null ? (value as ApiRecord) : undefined
  const query = useQuery({
    ...titleQuery(api, target, id),
    enabled: target !== undefined && id !== undefined && embedded === undefined,
  })
  if (id === undefined) return { status: 'none' }
  if (embedded) return { status: 'ready', id, label: recordTitle(target, { ...embedded, id }) }
  // No target in this actor's manifest: there is nothing to look up, and the id is all we have.
  if (target === undefined) return { status: 'missing', id }
  if (query.isError) return { status: 'failed', id }
  if (query.data === undefined) return { status: 'loading', id }
  if (query.data === null) return { status: 'missing', id }
  return { status: 'ready', id, label: recordTitle(target, query.data) }
}

/**
 * The title of the record a relation value points to. An embedded record is used directly; a bare
 * id is looked up (batched, cached). Returns `undefined` while loading or when it cannot be found.
 */
export function useRelationLabel(field: FieldDescriptor, value: unknown): string | undefined {
  const title = useRelationTitle(field, value)
  return title.status === 'ready' ? title.label : undefined
}

/**
 * Put related records the detail page received with the record (`?include=`) into the title
 * cache, and the record itself (related lists point back at it), so their titles need no request.
 * An embedded record whose id isn't the foreign key's value is ignored (never a wrong title).
 */
export function seedRelationTitles(
  queryClient: QueryClient,
  resource: ResourceDescriptor,
  loaded: RecordWithIncludes,
): void {
  const { record, included } = loaded
  queryClient.setQueryData(relationTitleKey(resource.path, record.id), record)
  for (const [fieldName, { target, record: related }] of included) {
    const id = relationId(record[fieldName])
    if (id === undefined) continue
    if (related === null) queryClient.setQueryData(relationTitleKey(target.path, id), null)
    else if (related.id === id) queryClient.setQueryData(relationTitleKey(target.path, id), related)
  }
}
