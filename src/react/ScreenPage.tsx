/**
 * `<ScreenPage>`: draws one admin screen from the manifest (hub RFC-0016) by its type. The app
 * shell (`<StrutvaneApp>`) routes each screen's `path` here; an app that builds its own shell can
 * use it the same way.
 *
 * Only the types `parseManifest` kept reach this component (`table-timeline`, `widget-grid` and
 * RFC-0037's `resource-board` / `resource-calendar`, type version 1); every other entry was
 * dropped with a warning when the manifest was read, so an unknown type never gets here.
 *
 * @module
 */
import type { ReactElement, ReactNode } from 'react'
import type { ScreenClient } from '../core/screen-client.ts'
import type { UiScreen } from '../core/screens.ts'
import { ResourceBoard } from './ResourceBoard.tsx'
import { ResourceCalendar } from './ResourceCalendar.tsx'
import { TableTimeline } from './TableTimeline.tsx'
import { WidgetGrid } from './WidgetGrid.tsx'

/** Props of {@link ScreenPage}. */
export interface ScreenPageProps {
  readonly screen: UiScreen
  /** Every screen of the manifest (drill-down link targets). */
  readonly screens: readonly UiScreen[]
  /** GET-only client bound to the manifest's origin (`createScreenClient`). */
  readonly client: ScreenClient
  /**
   * The query-key scope: the actor's id and tenant, so cached screen data never crosses people or
   * tenants.
   */
  readonly scope: readonly string[]
  /** The "not found or no access" page, shown for a 403/404 (no enumeration). */
  readonly notFound: ReactNode
  /**
   * The IANA time zone calendars show `timestamp` events in (RFC-0037 §11 Q6). Default: the
   * browser's; pass the app's zone to pin it.
   */
  readonly timeZone?: string
}

/**
 * One admin screen.
 *
 * @example
 * <ScreenPage screen={screen} screens={screensOf(manifest)} client={client} scope={[actor.id, tenant]} notFound={<NotFound />} />
 */
export function ScreenPage(props: ScreenPageProps): ReactElement {
  const { screen } = props
  if (screen.type === 'table-timeline')
    return (
      <TableTimeline
        screen={screen}
        screens={props.screens}
        client={props.client}
        scope={props.scope}
        notFound={props.notFound}
      />
    )
  // Boards and calendars read the resource's own API through the app's `ResourceApi`; their state
  // is per mount, so a different actor or tenant (the scope) always starts from nothing.
  if (screen.type === 'resource-board')
    return (
      <ResourceBoard key={props.scope.join('\u0000')} screen={screen} notFound={props.notFound} />
    )
  if (screen.type === 'resource-calendar')
    return (
      <ResourceCalendar
        key={props.scope.join('\u0000')}
        screen={screen}
        notFound={props.notFound}
        {...(props.timeZone !== undefined ? { timeZone: props.timeZone } : {})}
      />
    )
  return (
    <WidgetGrid
      screen={screen}
      client={props.client}
      scope={props.scope}
      notFound={props.notFound}
    />
  )
}
