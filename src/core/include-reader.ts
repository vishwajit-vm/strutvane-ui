/**
 * Which {@link ResourceApi} objects can read one record with `?include=` (issue #60).
 *
 * `ResourceApi.get` takes no query on purpose (it is a public seam other transports implement), so
 * the capability is attached out of band: the built-in HTTP client registers a reader for the
 * client object it returns, and the detail page asks {@link includeReaderOf}. A custom
 * `ResourceApi` has no reader, so its detail pages keep one plain `get` and the batched title
 * lookups: nothing is assumed about a transport the UI didn't build.
 *
 * Internal: not exported from the package entry points.
 *
 * @module
 */
import type { ApiRecord, ResourceApi } from './types.ts'

/** `GET {path}/{id}?include=a,b`: one record with the named relations embedded. */
export type IncludeReader = (
  path: string,
  id: string,
  include: readonly string[],
  signal?: AbortSignal,
) => Promise<ApiRecord>

const readers = new WeakMap<ResourceApi, IncludeReader>()

/** Attach `reader` to `api` (the HTTP client does this for the object it returns). */
export function registerIncludeReader(api: ResourceApi, reader: IncludeReader): void {
  readers.set(api, reader)
}

/** The include reader of `api`, or `undefined` when its transport can't send `?include=`. */
export function includeReaderOf(api: ResourceApi): IncludeReader | undefined {
  return readers.get(api)
}
