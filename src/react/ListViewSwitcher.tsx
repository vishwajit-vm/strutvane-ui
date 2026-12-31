/**
 * `<ListViewSwitcher>`: the links between the modes of a resource's list page (table, boards,
 * calendars; hub RFC-0037 G3). A labelled `nav`, one link per mode, the current one marked with
 * `aria-current="page"` (never by colour alone: the design styles `data-sv-part="view-modes"`).
 *
 * Shown only when a list page has more than one usable mode (`listViewModes`).
 *
 * @module
 */
import type { ReactElement } from 'react'
import { type ListViewMode, listViewHref } from '../core/list-views.ts'
import { useStrutvane } from './context.ts'
import { Link } from './router.tsx'

/** Props of {@link ListViewSwitcher}. */
export interface ListViewSwitcherProps {
  /** The list page's path, e.g. `/deals`. */
  readonly path: string
  /** The resource's plural label, for the navigation's name ("Views of Deals"). */
  readonly label: string
  readonly modes: readonly ListViewMode[]
  readonly current: ListViewMode
}

/**
 * The view-mode links of one list page; `null` with fewer than two modes.
 *
 * @example
 * <ListViewSwitcher path="/deals" label="Deals" modes={modes} current={modes[0]} />
 */
export function ListViewSwitcher(props: ListViewSwitcherProps): ReactElement | null {
  const { t } = useStrutvane()
  if (props.modes.length < 2) return null
  return (
    <nav
      aria-label={t('ui.resourceView.viewModes', { resource: props.label })}
      data-sv-part="view-modes"
    >
      <ul>
        {props.modes.map((mode) => (
          <li key={mode.key}>
            <Link
              to={listViewHref(props.path, props.modes, mode)}
              aria-current={mode.key === props.current.key ? 'page' : undefined}
              data-sv-view-mode={mode.kind === 'table' ? 'table' : mode.screen.type}
            >
              {mode.kind === 'table' ? t('ui.resourceView.table') : mode.screen.title}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  )
}
