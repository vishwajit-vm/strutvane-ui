/**
 * `<ResourceCalendar>`: the `resource-calendar` screen (hub RFC-0037 §5), a month and a week
 * calendar over one resource's `date` or `timestamp` column.
 *
 * - **Reads** (§5.1): the visible grid `[from, to)` becomes one or two range queries on the
 *   resource's own list API (two when events may have no end), each paged until a short page,
 *   with `maxEvents` as ONE budget for both; past it the calendar says it shows only part. Results
 *   are merged by primary key. Dates are `YYYY-MM-DD` for `date` columns and ISO 8601 UTC for
 *   `timestamp` columns.
 * - **Time zone** (§11 Q6): the browser's, or the `timeZone` prop to pin the app's; the header
 *   names it. `date` columns are never shifted.
 * - **Writes** (§4.6, §5.2): the resource's own `PATCH` with only the entry's `start` / `end`
 *   (`sendMove`). A move keeps the duration: by whole days in the month view (keeping the
 *   wall-clock time, across DST), by slots or days in the week view, by days only for `date`.
 * - **Optimistic UI** with rollback for every status (§5.3), as the board does.
 * - **Accessible** (§5.4): events are focusable with a roving tabindex per day; Space/Enter lifts,
 *   arrows move it (Left/Right a day; Up/Down a week in the month view, a slot in the week view),
 *   Space/Enter drops, Escape cancels; each step is announced politely; "Reschedule…" (a date or
 *   date-time input) is the single-pointer alternative.
 * - **Fail closed** (§4.6): an entry that doesn't fit this actor's descriptor shows "not
 *   available" and sends nothing.
 *
 * @module
 */
import type { Problem, ResourceDescriptor } from '@strutvane/framework/contracts'
import {
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { createIdempotencyKey } from '../core/ids.ts'
import { isApiProblemError } from '../core/problems.ts'
import { extrasOf, maxPerPage, recordKey } from '../core/resource-extensions.ts'
import {
  addDays,
  type EventTimes,
  eventDays,
  monthGrid,
  rangeFilterValues,
  reschedule,
  weekDays,
  zonedParts,
  zonedToUtc,
} from '../core/resource-views/calendar.ts'
import { checkResourceView } from '../core/resource-views/entry.ts'
import { calendarKey, type EventDragState, IDLE } from '../core/resource-views/keyboard.ts'
import { calendarMoveBody, type MoveBody, sendMove } from '../core/resource-views/moves.ts'
import {
  canLoadPage,
  DEFAULT_MAX_PAGE_SIZE,
  effectivePageSize,
  rangeQueries,
  withFields,
} from '../core/resource-views/query.ts'
import type { CalendarViewName, ResourceCalendarScreen } from '../core/resource-views/screens.ts'
import {
  applyReschedule,
  type CalendarState,
  type Card,
  calendarState,
  confirmReschedule,
  isPending,
  removeEvent,
  rollbackReschedule,
} from '../core/resource-views/state.ts'
import type { ApiRecord } from '../core/types.ts'
import { useStrutvane } from './context.ts'
import { useSkins } from './design-hooks.ts'
import {
  CardFields,
  type MoveFailure,
  MoveNotice,
  NotAvailable,
  ResourceViewFrame,
  RetryButton,
  readWaitSeconds,
  rowTitle,
  useAnnouncer,
  useMoveFailure,
  useViewApi,
} from './resource-view-kit.tsx'
import { useProblemText } from './screen-hooks.ts'

/** Props of {@link ResourceCalendar}. */
export interface ResourceCalendarProps {
  readonly screen: ResourceCalendarScreen
  /** What a `403`/`404` from the list API shows: the app's "not found or no access" page. */
  readonly notFound: ReactNode
  /**
   * The IANA time zone `timestamp` events are shown and moved in. Default: the browser's
   * (RFC-0037 §11 Q6); pass the app's `app.timezone` to pin it. An unknown zone falls back to UTC.
   */
  readonly timeZone?: string
  /** "Today" (tests pin it); default `Date.now`. */
  readonly now?: () => number
}

/**
 * The calendar page; checks the entry against this actor's descriptor first (RFC-0037 §4.6).
 *
 * @example
 * <ResourceCalendar screen={screen} notFound={<NotFound />} timeZone="Europe/Berlin" />
 */
export function ResourceCalendar(props: ResourceCalendarProps): ReactElement {
  const { manifest, api } = useStrutvane()
  const check = useMemo(() => checkResourceView(props.screen, manifest), [props.screen, manifest])
  if (!check.ok || api.listSearch === undefined) return <NotAvailable screen={props.screen} />
  return <Calendar {...props} resource={check.resource} movable={check.movable} />
}

/**
 * A usable IANA zone: `zone` when `Intl` knows it, else the browser's, else UTC.
 *
 * @example
 * resolveTimeZone('Mars/Olympus') // the browser's zone, or 'UTC'
 */
export function resolveTimeZone(zone?: string): string {
  const known = (candidate: string | undefined): candidate is string => {
    if (candidate === undefined || candidate === '') return false
    try {
      new Intl.DateTimeFormat('en', { timeZone: candidate })
      return true
    } catch {
      return false
    }
  }
  if (known(zone)) return zone
  const browser = new Intl.DateTimeFormat().resolvedOptions().timeZone
  return known(browser) ? browser : 'UTC'
}

const DAY_MS = 86_400_000

/** Whole days from `from` to `to` (both `YYYY-MM-DD`). */
export function dayDistance(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS)
}

/** An event's times as the list API returned them, or `undefined` when its start is unusable. */
function timesOf(
  row: Readonly<Record<string, unknown>>,
  screen: ResourceCalendarScreen,
): EventTimes | undefined {
  const start = row[screen.start]
  if (typeof start !== 'string' || start === '') return undefined
  const end = screen.end === undefined ? undefined : row[screen.end]
  return typeof end === 'string' && end !== '' ? { start, end } : { start, end: null }
}

interface CalendarProps extends ResourceCalendarProps {
  readonly resource: ResourceDescriptor
  readonly movable: boolean
}

/** The one request of a move: the row's route key, the body and its idempotency key. */
interface MoveStep {
  readonly key: string
  readonly body: MoveBody
  readonly idempotencyKey: string
}

/** What the visible range loaded. */
interface RangeLoad {
  readonly status: 'loading' | 'ready' | 'error'
  readonly truncated: boolean
  readonly problem?: Problem
  /** Seconds before Retry is offered (a 429's `Retry-After`). */
  readonly waitSeconds?: number
}

function Calendar(props: CalendarProps): ReactElement {
  const { screen, resource, movable } = props
  const { api, t, locale } = useStrutvane()
  const { listSearch, reauth } = useViewApi()
  const { Alert, Button } = useSkins()
  const problemText = useProblemText()
  const titleId = useId()
  const rangeId = useId()
  const instructionsId = useId()
  const announcer = useAnnouncer()
  const describeFailure = useMoveFailure()
  const zone = useMemo(() => resolveTimeZone(props.timeZone), [props.timeZone])
  const now = props.now ?? Date.now
  const today = zonedParts(now(), zone).date
  const serverMax = maxPerPage(resource) ?? DEFAULT_MAX_PAGE_SIZE
  const routeKey = extrasOf(resource).routeKey

  const [view, setView] = useState<CalendarViewName>(screen.views[0] ?? 'month')
  const [anchor, setAnchor] = useState(today)
  const weeks = useMemo(() => {
    if (view === 'week') return [weekDays(anchor, screen.weekStartsOn)]
    const [year, month] = anchor.split('-').map(Number)
    return monthGrid(year ?? 1970, month ?? 1, screen.weekStartsOn)
  }, [view, anchor, screen.weekStartsOn])
  const gridDays = weeks.flat()
  const from = gridDays[0] ?? anchor
  const last = gridDays.at(-1) ?? anchor
  const to = addDays(last, 1)

  const [state, setState] = useState<CalendarState>(() => calendarState([]))
  const stateRef = useRef(state)
  const update = useCallback((next: (current: CalendarState) => CalendarState) => {
    stateRef.current = next(stateRef.current)
    setState(stateRef.current)
  }, [])
  const [load, setLoad] = useState<RangeLoad>({ status: 'loading', truncated: false })
  const [denied, setDenied] = useState(false)
  const [reloads, setReloads] = useState(0)
  const [stale, setStale] = useState(false)
  const [failure, setFailure] = useState<{ failure: MoveFailure; retry?: () => void }>()
  const [drag, setDrag] = useState<EventDragState>(IDLE)
  const [active, setActive] = useState<Readonly<Record<string, number>>>({})
  const dragId = useRef<string | undefined>(undefined)
  // Events with a write in flight (one move per event, RFC-0037 §5.3), and how many times the range
  // has loaded (a move that outlived a reload asks for one more).
  const moving = useRef(new Set<string>())
  const loaded = useRef(0)
  // Aborted when the calendar goes away (it is keyed by actor and tenant).
  const sending = useRef<AbortController | undefined>(undefined)
  useEffect(() => {
    const controller = new AbortController()
    sending.current = controller
    return () => controller.abort()
  }, [])
  const elements = useRef(new Map<string, HTMLElement>())
  const focusAfter = useRef<string | undefined>(undefined)

  // Load the visible range: every query pages until a short page; `maxEvents` is one budget.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `reloads` is the Try again / reload trigger.
  useEffect(() => {
    if (listSearch === undefined) return
    const controller = new AbortController()
    const signal = controller.signal
    setLoad((l) => ({ ...l, status: 'loading' }))
    void (async () => {
      const range = rangeFilterValues(screen, from, to, zone)
      const merged = new Map<string, Card>()
      let truncated = false
      const size = effectivePageSize(screen.pageSize, serverMax)
      try {
        const queries = rangeQueries(screen, range, 1, serverMax).length
        // Pages per query: enough for the whole budget and one more, never more (a tiny page
        // size must not turn one month into a thousand requests).
        const maxPages = Math.ceil(screen.maxEvents / size) + 1
        for (let q = 0; q < queries && !truncated; q++) {
          for (let page = 1; ; page++) {
            if (page > maxPages || !canLoadPage(screen, page, serverMax)) {
              truncated = true
              break
            }
            const query = rangeQueries(screen, range, page, serverMax)[q]
            if (query === undefined) break
            const result = await listSearch(resource.path, withFields(query, [routeKey]), signal)
            if (signal.aborted) return
            const before = merged.size
            for (const record of result.data) {
              if (merged.has(record.id)) continue
              if (merged.size >= screen.maxEvents) {
                truncated = true
                break
              }
              merged.set(record.id, { id: record.id, row: record })
            }
            if (truncated || result.data.length < size || !result.meta.page.hasMore) break
            // A full page of rows already seen: the server isn't advancing; stop, say it's partial.
            if (merged.size === before) {
              truncated = true
              break
            }
          }
        }
        update(() => calendarState([...merged.values()]))
        loaded.current += 1
        setLoad({ status: 'ready', truncated })
      } catch (error) {
        if (signal.aborted) return
        const problem = isApiProblemError(error) ? error.problem : undefined
        if (problem?.status === 401) reauth()
        if (problem?.status === 403 || problem?.status === 404) setDenied(true)
        const waitSeconds = readWaitSeconds(error)
        setLoad({
          status: 'error',
          truncated: false,
          ...(problem !== undefined ? { problem } : {}),
          ...(waitSeconds !== undefined ? { waitSeconds } : {}),
        })
      }
    })()
    return () => controller.abort()
  }, [
    screen,
    from,
    to,
    zone,
    serverMax,
    routeKey,
    listSearch,
    resource.path,
    update,
    reauth,
    reloads,
  ])

  // A rollback that may have left the range stale reloads it once no move is in flight.
  const idle = Object.keys(state.pending).length === 0
  useEffect(() => {
    if (!idle || !stale) return
    setStale(false)
    setReloads((n) => n + 1)
  }, [idle, stale])

  useLayoutEffect(() => {
    const id = focusAfter.current
    if (id === undefined) return
    const element = elements.current.get(id)
    if (element !== undefined && document.activeElement !== element) element.focus()
    focusAfter.current = undefined
  })

  const formatters = useMemo(() => {
    const safe = (options: Intl.DateTimeFormatOptions) => {
      try {
        return new Intl.DateTimeFormat(locale, options)
      } catch {
        return new Intl.DateTimeFormat('en', options)
      }
    }
    return {
      day: safe({
        timeZone: 'UTC',
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      }),
      dayNumber: safe({ timeZone: 'UTC', day: 'numeric' }),
      weekday: safe({ timeZone: 'UTC', weekday: 'short' }),
      month: safe({ timeZone: 'UTC', month: 'long', year: 'numeric' }),
      date: safe({ timeZone: 'UTC', dateStyle: 'medium' }),
      dateTime: safe({ timeZone: zone, dateStyle: 'medium', timeStyle: 'short' }),
      time: safe({ timeZone: zone, timeStyle: 'short' }),
    }
  }, [locale, zone])
  const utcDay = (date: string) => new Date(`${date}T00:00:00Z`)
  const when = (times: EventTimes): string => {
    if (screen.allDay) {
      const days = eventDays(screen, times, zone)
      const first = formatters.date.format(utcDay(days.first))
      return days.last === days.first
        ? first
        : `${first} – ${formatters.date.format(utcDay(days.last))}`
    }
    const start = formatters.dateTime.format(new Date(times.start))
    if (times.end == null) return start
    return `${start} – ${formatters.dateTime.format(new Date(times.end))}`
  }

  const fail = (next: MoveFailure, retry?: () => void) => {
    announcer.announce(next.message)
    setFailure(retry === undefined ? { failure: next } : { failure: next, retry })
  }

  type Target =
    | { readonly days: number; readonly slots: number }
    | { readonly start: string; readonly end?: string }

  /** The new times of an event for a target, or `undefined` when they can't be computed. */
  const targetTimes = (
    times: EventTimes,
    target: Target,
  ): { start: string; end?: string } | undefined => {
    try {
      if ('days' in target) return { ...reschedule(screen, times, target, zone) }
      return { start: target.start, ...(target.end !== undefined ? { end: target.end } : {}) }
    } catch {
      return undefined
    }
  }

  /** Reload the range now, or after a 429's wait (a reload at once would spend the quota again). */
  const reloadAfter = (failure: MoveFailure) => {
    if (failure.outcome !== 'throttled' || failure.waitSeconds === undefined) {
      setStale(true)
      return
    }
    const signal = sending.current?.signal
    setTimeout(() => {
      if (!signal?.aborted) setStale(true)
    }, failure.waitSeconds * 1000)
  }

  /** Send one move with its own idempotency key; stops quietly once the calendar is gone. */
  const send = (step: MoveStep): Promise<ApiRecord> => {
    const signal = sending.current?.signal
    return sendMove({
      api,
      resource,
      view: screen,
      key: step.key,
      body: step.body,
      idempotencyKey: step.idempotencyKey,
      ...(signal !== undefined ? { signal } : {}),
    })
  }

  /** What a failed send does: put the event back (or remove it), reload, offer Try again. */
  const settleFailure = (error: unknown, id: string, title: string, step: MoveStep) => {
    if (sending.current?.signal.aborted) return
    const result = describeFailure(error, title)
    if (result.outcome === 'gone') update((s) => removeEvent(s, id))
    else update((s) => (isPending(s, id) ? rollbackReschedule(s, id) : s))
    if (result.outcome !== 'reject') reloadAfter(result)
    if (result.outcome === 'reauth') reauth()
    focusAfter.current = document.activeElement === elements.current.get(id) ? id : undefined
    fail(result, result.retryable ? () => void retry(id, title, step) : undefined)
  }

  /**
   * Try again: send EXACTLY the first attempt's body, row key and idempotency key (never a
   * relative move recomputed from reloaded data, which would apply twice when the first attempt
   * reached the server), then reload.
   */
  const retry = async (id: string, title: string, step: MoveStep): Promise<void> => {
    if (moving.current.has(id)) return
    moving.current.add(id)
    setFailure(undefined)
    try {
      await send(step)
      setStale(true)
    } catch (error) {
      settleFailure(error, id, title, step)
    } finally {
      moving.current.delete(id)
    }
  }

  const performMove = async (id: string, target: Target): Promise<void> => {
    // One move per event, also across range reloads (which start from the server's rows).
    if (moving.current.has(id)) return
    const current = stateRef.current
    if (isPending(current, id)) return
    const event = current.events.find((e) => String(e.id) === id)
    if (event === undefined) return
    const title = rowTitle(event.row, screen.titleField, id)
    const times = timesOf(event.row, screen)
    const next = times === undefined ? undefined : targetTimes(times, target)
    let body: MoveBody
    try {
      if (next === undefined) throw new RangeError('The event has no usable start.')
      body = calendarMoveBody(screen, {
        start: next.start,
        ...(screen.end !== undefined && next.end !== undefined ? { end: next.end } : {}),
      })
    } catch (error) {
      fail(describeFailure(error, title))
      return
    }
    const step: MoveStep = {
      key: recordKey(resource, event.row as ApiRecord),
      body,
      idempotencyKey: createIdempotencyKey(),
    }
    moving.current.add(id)
    const seen = loaded.current
    update((s) => applyReschedule(s, id, body))
    setFailure(undefined)
    announcer.announce(
      t('resource-views.client.event_dropped', {
        title,
        when: when({ start: next?.start ?? '', end: next?.end ?? null }),
      }),
    )
    try {
      const row = await send(step)
      update((s) => (isPending(s, id) ? confirmReschedule(s, id, row) : s))
      // The range reloaded while this move was out: its rows may predate the write.
      if (loaded.current !== seen) setStale(true)
    } catch (error) {
      settleFailure(error, id, title, step)
    } finally {
      moving.current.delete(id)
    }
  }

  // Which days each event shows on: from its first to its last day, inside the grid.
  const byDay = useMemo(() => {
    const map = new Map<string, { card: Card; times: EventTimes; first: boolean }[]>()
    for (const card of state.events) {
      const times = timesOf(card.row, screen)
      if (times === undefined) continue
      let days: { readonly first: string; readonly last: string }
      try {
        days = eventDays(screen, times, zone)
      } catch {
        continue
      }
      // `YYYY-MM-DD` strings order as dates: clip the event to the visible grid.
      const start = [days.first, from].sort()[1] ?? from
      const end = [days.last, last].sort()[0] ?? last
      for (let day = start, first = true; day <= end; day = addDays(day, 1), first = false) {
        const list = map.get(day) ?? []
        list.push({ card, times, first })
        map.set(day, list)
      }
    }
    for (const list of map.values())
      list.sort((a, b) =>
        a.times.start < b.times.start ? -1 : a.times.start > b.times.start ? 1 : 0,
      )
    return map
  }, [state.events, screen, zone, from, last])

  const daysWithEvents = gridDays.filter((day) => (byDay.get(day) ?? []).some((e) => e.first))

  const onEventKey = (
    event: KeyboardEvent<HTMLElement>,
    day: string,
    index: number,
    card: Card,
    times: EventTimes,
  ) => {
    const id = String(card.id)
    const title = rowTitle(card.row, screen.titleField, id)
    if (drag.mode === 'idle') {
      if (event.target !== event.currentTarget) return
      if (movable && !isPending(state, id)) {
        const lifted = calendarKey(IDLE, event.key, id, { view, allDay: screen.allDay })
        if (lifted.handled) {
          event.preventDefault()
          setDrag(lifted.state)
          setFailure(undefined)
          announcer.announce(t('resource-views.client.event_lifted', { title, when: when(times) }))
          return
        }
      }
      const focusables = (d: string) => (byDay.get(d) ?? []).filter((e) => e.first)
      const focus = (d: string, i: number) => {
        const list = focusables(d)
        const target = list[Math.min(Math.max(i, 0), list.length - 1)]
        if (target === undefined) return
        event.preventDefault()
        setActive((a) => ({ ...a, [d]: list.indexOf(target) }))
        elements.current.get(String(target.card.id))?.focus()
      }
      if (event.key === 'ArrowDown') focus(day, index + 1)
      else if (event.key === 'ArrowUp') focus(day, index - 1)
      else if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        const at = daysWithEvents.indexOf(day)
        const next = daysWithEvents[at + (event.key === 'ArrowRight' ? 1 : -1)]
        if (next !== undefined) focus(next, 0)
      }
      return
    }
    const result = calendarKey(drag, event.key, id, { view, allDay: screen.allDay })
    if (result.handled) event.preventDefault()
    setDrag(result.state)
    const effect = result.effect
    if (effect?.kind === 'drop') {
      focusAfter.current = id
      void performMove(id, { days: effect.days, slots: effect.slots })
      return
    }
    if (effect?.kind === 'cancel') {
      // Escape keeps focus on the item; Tab cancels and lets focus move on (WCAG 2.1.2).
      if (event.key !== 'Tab') focusAfter.current = id
      announcer.announce(t('resource-views.client.event_cancelled', { title, when: when(times) }))
      return
    }
    if (result.announce === 'event_over' && result.state.mode === 'lifted') {
      const next = targetTimes(times, { days: result.state.days, slots: result.state.slots })
      if (next !== undefined)
        announcer.announce(
          t('resource-views.client.event_over', {
            title,
            when: when({ start: next.start, end: next.end ?? null }),
          }),
        )
    }
  }

  const onDragOver = (event: DragEvent<HTMLElement>) => {
    if (dragId.current === undefined) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
  }
  const onDrop = (event: DragEvent<HTMLElement>, day: string) => {
    const id = dragId.current
    if (id === undefined) return
    event.preventDefault()
    dragId.current = undefined
    const card = stateRef.current.events.find((e) => String(e.id) === id)
    const times = card === undefined ? undefined : timesOf(card.row, screen)
    if (times === undefined) return
    let first: string
    try {
      first = eventDays(screen, times, zone).first
    } catch {
      return
    }
    const days = dayDistance(first, day)
    if (days !== 0) void performMove(id, { days, slots: 0 })
  }

  const step = (direction: -1 | 1) => {
    if (view === 'week') setAnchor((a) => addDays(a, 7 * direction))
    else {
      const [year = 1970, month = 1] = anchor.split('-').map(Number)
      const target = new Date(Date.UTC(year, month - 1 + direction, 1))
      setAnchor(target.toISOString().slice(0, 10))
    }
  }

  if (denied) return <>{props.notFound}</>

  const rangeLabel =
    view === 'month'
      ? formatters.month.format(utcDay(`${anchor.slice(0, 8)}01`))
      : `${formatters.date.format(utcDay(from))} – ${formatters.date.format(utcDay(last))}`

  const toolbar = (
    <div data-sv-part="calendar-toolbar">
      <Button
        size="sm"
        variant="secondary"
        onClick={() => step(-1)}
        aria-label={t(
          view === 'week' ? 'ui.resourceView.previousWeek' : 'ui.resourceView.previousMonth',
        )}
      >
        {t('ui.resourceView.previous')}
      </Button>
      <Button size="sm" variant="secondary" onClick={() => setAnchor(today)}>
        {t('ui.resourceView.today')}
      </Button>
      <Button
        size="sm"
        variant="secondary"
        onClick={() => step(1)}
        aria-label={t(view === 'week' ? 'ui.resourceView.nextWeek' : 'ui.resourceView.nextMonth')}
      >
        {t('ui.resourceView.next')}
      </Button>
      {screen.views.length > 1 ? (
        <fieldset data-sv-part="calendar-views">
          <legend data-sv-part="visually-hidden">{t('ui.resourceView.views')}</legend>
          {screen.views.map((name) => (
            <Button
              key={name}
              size="sm"
              variant={name === view ? 'primary' : 'ghost'}
              aria-pressed={name === view}
              onClick={() => setView(name)}
            >
              {t(name === 'month' ? 'ui.resourceView.month' : 'ui.resourceView.week')}
            </Button>
          ))}
        </fieldset>
      ) : null}
    </div>
  )

  return (
    <ResourceViewFrame screen={screen} titleId={titleId} actions={toolbar}>
      {announcer.region}
      {movable ? (
        <p id={instructionsId} data-sv-part="visually-hidden">
          {t('resource-views.client.instructions')}
        </p>
      ) : null}
      <p data-sv-part="calendar-range">
        <span id={rangeId} aria-live="polite">
          {rangeLabel}
        </span>
        {screen.allDay ? null : (
          <span data-sv-part="calendar-zone"> {t('ui.resourceView.timeZone', { zone })}</span>
        )}
      </p>
      <MoveNotice
        failure={failure?.failure}
        onRetry={failure?.retry}
        onDismiss={() => setFailure(undefined)}
      />
      {load.status === 'loading' ? (
        <p data-sv-part="screen-status" aria-live="polite">
          {t('ui.resourceView.loading')}
        </p>
      ) : null}
      {load.status === 'error' ? (
        <Alert tone="danger" role="alert">
          {load.problem !== undefined
            ? problemText(load.problem)
            : t('ui.resourceView.loadFailed', { name: screen.title })}{' '}
          <RetryButton
            waitSeconds={load.waitSeconds}
            failure={load}
            onClick={() => setReloads((n) => n + 1)}
          />
        </Alert>
      ) : null}
      {load.truncated ? (
        <Alert tone="warning" data-sv-part="calendar-truncated">
          {t('resource-views.client.truncated')}
        </Alert>
      ) : null}
      <table
        data-sv-part="calendar-grid"
        data-sv-view={view}
        aria-labelledby={rangeId}
        aria-busy={load.status === 'loading' ? 'true' : undefined}
      >
        <thead>
          <tr>
            {(weeks[0] ?? []).map((day) => (
              <th key={day} scope="col" abbr={formatters.day.format(utcDay(day)).split(',')[0]}>
                {formatters.weekday.format(utcDay(day))}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((week) => (
            <tr key={week[0]}>
              {week.map((day) => {
                const entries = byDay.get(day) ?? []
                const focusable = entries.filter((e) => e.first)
                const activeIndex = Math.min(active[day] ?? 0, Math.max(focusable.length - 1, 0))
                const label = t('ui.resourceView.day', {
                  date: formatters.day.format(utcDay(day)),
                  count: entries.length,
                })
                return (
                  <td
                    key={day}
                    data-sv-part="calendar-day"
                    data-sv-date={day}
                    data-sv-outside={
                      view === 'month' && day.slice(0, 7) !== anchor.slice(0, 7)
                        ? 'true'
                        : undefined
                    }
                    aria-current={day === today ? 'date' : undefined}
                    onDragOver={onDragOver}
                    onDrop={(event) => onDrop(event, day)}
                  >
                    <span data-sv-part="calendar-day-number" aria-hidden="true">
                      {formatters.dayNumber.format(utcDay(day))}
                    </span>
                    <ul data-sv-part="calendar-events" aria-label={label}>
                      {entries.map((entry) => {
                        const id = String(entry.card.id)
                        const lifted = drag.mode === 'lifted' && String(drag.id) === id
                        const preview =
                          lifted && drag.mode === 'lifted'
                            ? targetTimes(entry.times, { days: drag.days, slots: drag.slots })
                            : undefined
                        return (
                          <CalendarEvent
                            key={id}
                            card={entry.card}
                            times={entry.times}
                            interactive={entry.first}
                            tabbable={entry.first && focusable.indexOf(entry) === activeIndex}
                            lifted={lifted}
                            pending={isPending(state, id)}
                            movable={movable}
                            when={when(entry.times)}
                            preview={
                              preview === undefined
                                ? undefined
                                : when({ start: preview.start, end: preview.end ?? null })
                            }
                            screen={screen}
                            resource={resource}
                            zone={zone}
                            instructionsId={movable ? instructionsId : undefined}
                            elements={elements.current}
                            onKey={(event) =>
                              onEventKey(
                                event,
                                day,
                                focusable.indexOf(entry),
                                entry.card,
                                entry.times,
                              )
                            }
                            onFocus={() =>
                              setActive((a) => ({ ...a, [day]: focusable.indexOf(entry) }))
                            }
                            onDragStart={(event) => {
                              dragId.current = id
                              event.dataTransfer.effectAllowed = 'move'
                              event.dataTransfer.setData(
                                'text/plain',
                                rowTitle(entry.card.row, screen.titleField, id),
                              )
                            }}
                            onDragEnd={() => {
                              dragId.current = undefined
                            }}
                            onReschedule={(target) => void performMove(id, target)}
                          />
                        )
                      })}
                    </ul>
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {load.status === 'ready' && state.events.length === 0 ? (
        <p data-sv-part="calendar-empty">{t('ui.resourceView.noEvents')}</p>
      ) : null}
    </ResourceViewFrame>
  )
}

interface EventProps {
  readonly card: Card
  readonly times: EventTimes
  /** The event's first visible day: focusable and movable there; a continuation elsewhere. */
  readonly interactive: boolean
  readonly tabbable: boolean
  readonly lifted: boolean
  readonly pending: boolean
  readonly movable: boolean
  readonly when: string
  readonly preview: string | undefined
  readonly screen: ResourceCalendarScreen
  readonly resource: ResourceDescriptor
  readonly zone: string
  readonly instructionsId: string | undefined
  readonly elements: Map<string, HTMLElement>
  readonly onKey: (event: KeyboardEvent<HTMLElement>) => void
  readonly onFocus: () => void
  readonly onDragStart: (event: DragEvent<HTMLElement>) => void
  readonly onDragEnd: () => void
  readonly onReschedule: (target: { readonly start: string; readonly end?: string }) => void
}

/** The value of a date or `datetime-local` input for an event's start in `zone`. */
export function inputValueOf(times: EventTimes, allDay: boolean, zone: string): string {
  if (allDay) return times.start.slice(0, 10)
  const { date, minutes } = zonedParts(Date.parse(times.start), zone)
  const hours = String(Math.floor(minutes / 60)).padStart(2, '0')
  return `${date}T${hours}:${String(minutes % 60).padStart(2, '0')}`
}

/**
 * The new start and end of an event from a "Reschedule…" input (`YYYY-MM-DD` or
 * `YYYY-MM-DDTHH:MM` in `zone`), keeping its duration; `undefined` for an unusable value.
 *
 * @example
 * rescheduleFromInput({ start: '2026-12-01', end: '2026-12-03' }, '2026-12-10', true, 'UTC')
 * // { start: '2026-12-10', end: '2026-12-12' }
 */
export function rescheduleFromInput(
  times: EventTimes,
  value: string,
  allDay: boolean,
  zone: string,
): { readonly start: string; readonly end?: string } | undefined {
  try {
    if (allDay) {
      const match = /^(\d{4}-\d{2}-\d{2})$/.exec(value)
      if (match === null) return undefined
      const days = dayDistance(times.start.slice(0, 10), value)
      if (!Number.isSafeInteger(days) || addDays(times.start.slice(0, 10), days) !== value)
        return undefined
      return times.end == null
        ? { start: value }
        : { start: value, end: addDays(times.end.slice(0, 10), days) }
    }
    const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/.exec(value)
    if (match === null) return undefined
    const [, date = '', hh = '', mm = ''] = match
    const hours = Number(hh)
    const minutes = Number(mm)
    if (hours > 23 || minutes > 59) return undefined
    const startMs = zonedToUtc(date, hours * 60 + minutes, zone)
    const oldStart = Date.parse(times.start)
    if (Number.isNaN(startMs) || Number.isNaN(oldStart)) return undefined
    const start = new Date(startMs).toISOString()
    if (times.end == null) return { start }
    const oldEnd = Date.parse(times.end)
    if (Number.isNaN(oldEnd)) return undefined
    return { start, end: new Date(startMs + (oldEnd - oldStart)).toISOString() }
  } catch {
    return undefined
  }
}

/** One event: focusable and draggable on its first visible day, with "Reschedule…". */
function CalendarEvent(props: EventProps): ReactElement {
  const { t } = useStrutvane()
  const { Button, Input, Field } = useSkins()
  const { card, screen } = props
  const id = String(card.id)
  const title = rowTitle(card.row, screen.titleField, id)
  const titleId = useId()
  const whenId = useId()
  const formId = useId()
  const inputId = useId()
  const errorId = useId()
  const [open, setOpen] = useState(false)
  const [error, setError] = useState(false)
  const toggle = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const canMove = props.interactive && props.movable && !props.pending

  useEffect(() => {
    if (open) input.current?.focus()
  }, [open])

  if (!props.interactive)
    return (
      <li data-sv-part="calendar-event" data-sv-continued="true" aria-hidden="true">
        <p data-sv-part="calendar-event-title">{title}</p>
      </li>
    )

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const target = rescheduleFromInput(
      props.times,
      input.current?.value ?? '',
      screen.allDay,
      props.zone,
    )
    if (target === undefined) {
      setError(true)
      input.current?.focus()
      return
    }
    setError(false)
    setOpen(false)
    toggle.current?.focus()
    props.onReschedule(target)
  }

  return (
    <li
      ref={(element) => {
        if (element === null) props.elements.delete(id)
        else props.elements.set(id, element)
      }}
      tabIndex={props.tabbable ? 0 : -1}
      data-sv-part="calendar-event"
      data-sv-event={id}
      data-sv-state={props.lifted ? 'lifted' : props.pending ? 'saving' : undefined}
      aria-labelledby={titleId}
      aria-describedby={[whenId, props.instructionsId].filter(Boolean).join(' ')}
      aria-busy={props.pending ? 'true' : undefined}
      draggable={canMove}
      onKeyDown={props.onKey}
      onFocus={(event) => {
        if (event.target === event.currentTarget) props.onFocus()
      }}
      onDragStart={canMove ? props.onDragStart : undefined}
      onDragEnd={props.onDragEnd}
    >
      <p id={titleId} data-sv-part="calendar-event-title">
        {title}
      </p>
      <p id={whenId} data-sv-part="calendar-event-time">
        {props.when}
      </p>
      {props.preview !== undefined ? (
        <p data-sv-part="calendar-event-target">→ {props.preview}</p>
      ) : null}
      <CardFields
        resource={props.resource}
        fields={screen.cardFields}
        record={card.row as ApiRecord}
      />
      {props.pending ? (
        <p data-sv-part="calendar-event-status">{t('ui.resourceView.moving')}</p>
      ) : null}
      {canMove ? (
        <>
          <Button
            ref={toggle}
            size="sm"
            variant="ghost"
            tabIndex={props.tabbable ? 0 : -1}
            aria-expanded={open}
            aria-controls={open ? formId : undefined}
            aria-label={t('ui.resourceView.rescheduleNamed', { title })}
            onClick={() => setOpen((o) => !o)}
          >
            {t('resource-views.client.reschedule')}
          </Button>
          {open ? (
            <form
              id={formId}
              data-sv-part="calendar-reschedule"
              noValidate
              onSubmit={submit}
              onKeyDown={(event) => {
                if (event.key !== 'Escape') return
                event.stopPropagation()
                setOpen(false)
                toggle.current?.focus()
              }}
            >
              <Field
                label={t('ui.resourceView.newStart')}
                htmlFor={inputId}
                required
                {...(error ? { error: t('ui.resourceView.invalidDate'), errorId } : {})}
              >
                <Input
                  ref={input}
                  id={inputId}
                  type={screen.allDay ? 'date' : 'datetime-local'}
                  defaultValue={inputValueOf(props.times, screen.allDay, props.zone)}
                  aria-invalid={error ? 'true' : undefined}
                  aria-describedby={error ? errorId : undefined}
                  required
                />
              </Field>
              <Button type="submit" size="sm" variant="primary">
                {t('ui.resourceView.save')}
              </Button>
            </form>
          ) : null}
        </>
      ) : null}
    </li>
  )
}
