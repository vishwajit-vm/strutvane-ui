/**
 * Batched record lookup by id, for relation labels.
 *
 * A list of 100 invoices shows a customer name in every row. Fetching each customer separately
 * would cost one request per distinct id; this batcher collects every id requested in the same tick
 * and loads them together:
 * - with `filter[id][in]=…` (chunks of {@link LIST_QUERY_LIMITS.maxPageSize}) when the target
 *   resource allows `in` on its `id` field, the server-side cheap path;
 * - otherwise with one `GET {path}/{id}` per id, so it works against any API that has `show`. At
 *   most {@link MAX_CONCURRENT_GETS} of those are in flight at once: a page of 25 rows with 25
 *   distinct ids must not fire 25 requests together into the API's rate limiter (issue #60).
 *
 * The same id is never fetched twice at once: a `load` for an id already queued or in flight
 * shares that request (an in-flight map, on top of TanStack Query's cache in the hooks).
 *
 * An id the server does not return resolves to `undefined` (deleted, or not visible to this actor:
 * the UI then says "not available"). A failed request rejects only the ids it covered: a failed
 * `in` list rejects its chunk, a failed single `GET` rejects its own id.
 *
 * @module
 */
import { LIST_QUERY_LIMITS, type ResourceDescriptor } from '@strutvane/framework/contracts'
import { clampPageSize } from './list-state.ts'
import { isApiProblemError } from './problems.ts'
import { maxPerPage } from './resource-extensions.ts'
import type { ApiRecord, ResourceApi } from './types.ts'

/** Loads records of one resource by id, batching requests made in the same tick. */
export interface RecordBatcher {
  load(id: string): Promise<ApiRecord | undefined>
}

/** The most single-record `GET`s one batcher has in flight when the target has no `id in`. */
export const MAX_CONCURRENT_GETS = 4

interface Pending {
  readonly resolve: (record: ApiRecord | undefined) => void
  readonly reject: (error: unknown) => void
}

/** A missing or hidden record is not an error for a label; anything else is. */
function isMissing(error: unknown): boolean {
  return isApiProblemError(error) && (error.problem.status === 404 || error.problem.status === 403)
}

/**
 * Run `task` for every item, at most `limit` at a time. Never rejects: each task handles its own
 * failure.
 */
async function eachLimited<T>(
  items: readonly T[],
  limit: number,
  task: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const item = items[next] as T
      next++
      await task(item)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
}

/** Create a batcher for `resource`. Keep one per (api, resource), e.g. in a WeakMap. */
export function createRecordBatcher(api: ResourceApi, resource: ResourceDescriptor): RecordBatcher {
  const idField = resource.fields.find((f) => f.name === 'id')
  const canFilterIn = idField?.filterOperators.includes('in') === true
  // Never ask for more rows than the resource allows (its manifest `maxPerPage`).
  const chunkSize = clampPageSize(LIST_QUERY_LIMITS.maxPageSize, maxPerPage(resource))
  let queue = new Map<string, Pending[]>()
  let scheduled = false
  // Every id queued or being fetched, so a second `load` shares the first one's request.
  const inFlight = new Map<string, Promise<ApiRecord | undefined>>()

  const settle = (
    waiting: readonly Pending[] | undefined,
    outcome: () => ApiRecord | undefined,
  ) => {
    for (const p of waiting ?? []) {
      try {
        p.resolve(outcome())
      } catch (error) {
        p.reject(error)
      }
    }
  }

  async function loadChunkWithIn(
    ids: readonly string[],
    batch: ReadonlyMap<string, Pending[]>,
  ): Promise<void> {
    try {
      const result = await api.list(resource.path, {
        filter: { op: 'in', field: 'id', values: ids },
        page: { kind: 'offset', size: ids.length, number: 1 },
      })
      const found = new Map<string, ApiRecord>()
      for (const record of result.data) found.set(record.id, record)
      for (const id of ids) settle(batch.get(id), () => found.get(id))
    } catch (error) {
      for (const id of ids)
        settle(batch.get(id), () => {
          throw error
        })
    }
  }

  async function loadChunkOneByOne(
    ids: readonly string[],
    batch: ReadonlyMap<string, Pending[]>,
  ): Promise<void> {
    await eachLimited(ids, MAX_CONCURRENT_GETS, async (id) => {
      try {
        const record = await api.get(resource.path, id)
        settle(batch.get(id), () => record)
      } catch (error) {
        settle(batch.get(id), () => {
          if (isMissing(error)) return undefined
          throw error
        })
      }
    })
  }

  async function flush(): Promise<void> {
    const batch = queue
    queue = new Map()
    scheduled = false
    const ids = [...batch.keys()]
    for (let i = 0; i < ids.length; i += chunkSize) {
      const chunk = ids.slice(i, i + chunkSize)
      if (canFilterIn) await loadChunkWithIn(chunk, batch)
      else await loadChunkOneByOne(chunk, batch)
    }
  }

  return {
    load(id) {
      const shared = inFlight.get(id)
      if (shared) return shared
      const promise = new Promise<ApiRecord | undefined>((resolve, reject) => {
        queue.set(id, [{ resolve, reject }])
        if (!scheduled) {
          scheduled = true
          setTimeout(() => void flush(), 0)
        }
      })
      inFlight.set(id, promise)
      // Forget it once settled, so a later `load` asks again (the hooks' cache decides freshness).
      const forget = () => {
        if (inFlight.get(id) === promise) inFlight.delete(id)
      }
      promise.then(forget, forget)
      return promise
    },
  }
}
