/**
 * The list view-mode registry (hub RFC-0037 gap G3, package catalogue U5): a resource's own list
 * page can switch between its table and the boards and calendars served over that resource, so a
 * board or calendar is a **mode of the list page** instead of only a separate screen.
 *
 * An app names the modes per resource, in order, the first being the default:
 *
 * ```ts
 * <StrutvaneApp listViews={{ Deal: ['table', 'resource-views.pipeline'], Visit: ['resource-views.visits', 'table'] }} />
 * ```
 *
 * (This is what a resource's `*.ui.ts` `views: [...]` member feeds once the framework serves UI
 * config; until then it is a prop.) Each name is `'table'` or the id of a `resource-board` /
 * `resource-calendar` screen. Deny by default, like every screen rule:
 * - a screen that isn't in THIS actor's manifest, is another type, is over another resource, or
 *   fails the RFC-0037 §4.6 check against the resource is left out (never a broken tab);
 * - a repeated name counts once; a resource without a configuration, or with nothing usable
 *   left, shows the table alone (the list page is never lost).
 *
 * The chosen mode lives in the page's query string (`?view=<screen id>`), next to the table's own
 * list parameters, which never see it (`splitListView`). Framework-free: no React.
 *
 * @module
 */
import type { ResourceDescriptor, ResourceManifest } from '@strutvane/framework/contracts'
import { checkResourceView } from './resource-views/entry.ts'
import type { ResourceViewScreen } from './resource-views/screens.ts'
import { screensOf } from './screens.ts'

/** The query parameter that holds the chosen mode. */
export const LIST_VIEW_PARAM = 'view'

/** The name of the table mode. */
export const TABLE_VIEW = 'table'

/** Per resource name, the modes of its list page in order: `'table'` or a screen id. */
export type ListViewsConfig = Readonly<Record<string, readonly string[]>>

/** One mode of a list page. */
export type ListViewMode =
  | { readonly kind: 'table'; readonly key: 'table' }
  | { readonly kind: 'screen'; readonly key: string; readonly screen: ResourceViewScreen }

const TABLE_MODE: ListViewMode = Object.freeze({ kind: 'table', key: TABLE_VIEW })

/**
 * The usable modes of `resource`'s list page, in the configured order. Always at least one; the
 * table alone when nothing else is usable.
 *
 * @example
 * listViewModes(deals, { Deal: ['table', 'resource-views.pipeline'] }, manifest).map((m) => m.key)
 * // ['table', 'resource-views.pipeline']
 */
export function listViewModes(
  resource: Pick<ResourceDescriptor, 'name'>,
  config: ListViewsConfig | undefined,
  manifest: ResourceManifest,
): readonly ListViewMode[] {
  const names =
    config !== undefined && Object.hasOwn(config, resource.name) ? config[resource.name] : undefined
  if (names === undefined || !Array.isArray(names)) return [TABLE_MODE]
  const modes: ListViewMode[] = []
  const seen = new Set<string>()
  for (const name of names) {
    if (typeof name !== 'string' || seen.has(name)) continue
    seen.add(name)
    if (name === TABLE_VIEW) {
      modes.push(TABLE_MODE)
      continue
    }
    const screen = screensOf(manifest).find((s) => s.id === name)
    if (screen === undefined) continue
    if (screen.type !== 'resource-board' && screen.type !== 'resource-calendar') continue
    if (screen.resource !== resource.name) continue
    if (!checkResourceView(screen, manifest).ok) continue
    modes.push({ kind: 'screen', key: screen.id, screen })
  }
  return modes.length > 0 ? modes : [TABLE_MODE]
}

/**
 * Split a list page's query string into the chosen mode and the rest (the table's own list
 * parameters). A missing or unknown `view` chooses the first mode; it is never passed on.
 *
 * @example
 * splitListView('view=resource-views.pipeline&sort=name', modes) // { mode: <pipeline>, rest: 'sort=name' }
 */
export function splitListView(
  search: string,
  modes: readonly ListViewMode[],
): { readonly mode: ListViewMode; readonly rest: string } {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
  const asked = params.get(LIST_VIEW_PARAM)
  params.delete(LIST_VIEW_PARAM)
  const mode = modes.find((m) => m.key === asked) ?? modes[0] ?? TABLE_MODE
  return { mode, rest: params.toString() }
}

/**
 * The in-app link to a mode of a list page: the default mode is the plain path, any other adds
 * `?view=<key>`.
 *
 * @example
 * listViewHref('/deals', modes, modes[1]) // '/deals?view=resource-views.pipeline'
 */
export function listViewHref(
  path: string,
  modes: readonly ListViewMode[],
  mode: ListViewMode,
): string {
  if (modes[0]?.key === mode.key) return path
  return `${path}?${new URLSearchParams({ [LIST_VIEW_PARAM]: mode.key }).toString()}`
}
