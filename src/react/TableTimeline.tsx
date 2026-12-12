/**
 * `<TableTimeline>`: the `table-timeline` admin screen (hub RFC-0016 §3.5), the inspector's page.
 *
 * A newest-first table read from the screen's list endpoint with cursor paging ("Load older"),
 * tabs (filter presets), the declared filters and an optional time range, all kept in the page's
 * query string (`/inspector?type=query&request_id=…`) so a drill-down is a link that can be
 * bookmarked; a detail panel beside the table; drill-down links to other screens; and polling of
 * the first page while the page is visible.
 *
 * Failure scenarios (RFC-0016 §3.5 "Empty, loading and error states"):
 * - loading → skeleton rows; no rows → `ui.screen.empty`, or `ui.screen.emptyFiltered` with
 *   "Clear filters" when filters are on;
 * - 401 → the app's "sign in again" dialog (the query cache reports it);
 * - 403 / 404 from the list → the same "not found or no access" page as an unknown path;
 * - 404 from the detail → `ui.screen.rowGone` (entries are pruned);
 * - 400 / 422 → the problem's issues next to the filter they name, otherwise a banner;
 * - 429 / 503 → the catalog message; asked again after `Retry-After`; 503 also has Retry;
 * - other 5xx / offline → the catalog's server / network message (a 5xx `detail` is never shown);
 * - a row whose key is empty, `.` or `..` can't be opened (L8): no detail request is ever built
 *   from it, so `/entries/{id}` can't become `/entries/..` (= `/`).
 *
 * Every value is drawn as text (`screen-values.tsx`); every request is a GET to a same-site
 * endpoint of the manifest's origin (`screen-client.ts`).
 *
 * @module
 */
import type { Problem, ValidationIssue } from '@strutvane/framework/contracts'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  type FormEvent,
  type ReactElement,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'
import { problemIssues } from '../core/problems.ts'
import {
  readDetailRow,
  readTimelinePage,
  type ScreenClient,
  type TimelinePage,
} from '../core/screen-client.ts'
import {
  activeTab,
  fieldVisible,
  fillEndpoint,
  filtersForTab,
  linkHref,
  listParams,
  mergeRows,
  readDataKey,
  readTimelineQuery,
  rowKeyText,
  type ScreenRow,
  type TimelineQuery,
  timelineSearch,
  uniqueRows,
} from '../core/screen-data.ts'
import type { ScreenFilter, TableTimelineScreen, UiScreen } from '../core/screens.ts'
import { useStrutvane } from './context.ts'
import { useIllustrations, useSkins } from './design-hooks.ts'
import { PageHeading } from './PageHeading.tsx'
import { Link, useRouter } from './router.tsx'
import {
  isBackOff,
  MIN_REFRESH_SECONDS,
  pollInterval,
  problemOf,
  SCREEN_QUERY_OPTIONS,
  screenKey,
  useBackOffRetry,
  useProblemText,
} from './screen-hooks.ts'
import { ScreenValue } from './screen-values.tsx'

/**
 * Most rows a timeline keeps on screen. Beyond it the oldest are dropped (and "Load older" stops),
 * so a flood of recorded entries can't grow an open tab without bound.
 */
export const MAX_TIMELINE_ROWS = 1000

/** Props of {@link TableTimeline}. */
export interface TableTimelineProps {
  readonly screen: TableTimelineScreen
  /** Every screen of the manifest (drill-down link targets). */
  readonly screens: readonly UiScreen[]
  readonly client: ScreenClient
  /** The query-key scope: actor id and tenant (see `screenKey`). */
  readonly scope: readonly string[]
  /** What a 403/404 from the list shows: the app's "not found or no access" page. */
  readonly notFound: ReactNode
}

/** The page: header, tabs, filters, then the list for the current filter state. */
export function TableTimeline(props: TableTimelineProps): ReactElement {
  const { screen } = props
  const { t } = useStrutvane()
  const { search, navigate } = useRouter()
  const titleId = useId()
  const query = readTimelineQuery(screen, search)
  const canonical = timelineSearch(screen, query)
  const go = (next: TimelineQuery) => {
    const s = timelineSearch(screen, next)
    navigate(s === '' ? screen.path : `${screen.path}?${s}`)
  }
  // The issues of the last failed list request, shown next to the filters they name.
  const [issues, setIssues] = useState<readonly ValidationIssue[]>([])
  const [forbidden, setForbidden] = useState(false)
  const onForbidden = useCallback(() => setForbidden(true), [])
  // A new filter state starts clean.
  const shownState = useRef(canonical)
  if (shownState.current !== canonical) {
    shownState.current = canonical
    if (issues.length > 0) setIssues([])
  }
  if (forbidden) return <>{props.notFound}</>
  const filtersOn = Object.keys(query.filters).length > 0 || query.range !== undefined
  return (
    <section aria-labelledby={titleId} data-sv-part="screen" data-sv-screen-type="table-timeline">
      <PageHeading
        title={screen.title}
        titleId={titleId}
        {...(screen.description !== undefined
          ? { meta: <p data-sv-part="screen-description">{screen.description}</p> }
          : {})}
      />
      {screen.tabs !== undefined && screen.tabs.length > 0 ? (
        <TimelineTabs screen={screen} query={query} />
      ) : null}
      <TimelineFilters
        screen={screen}
        query={query}
        issues={issues}
        onApply={go}
        onClear={filtersOn ? () => navigate(screen.path) : undefined}
      />
      {screen.refresh !== undefined ? (
        <p data-sv-part="screen-refresh">
          {t('ui.screen.autoRefresh', {
            seconds: Math.max(screen.refresh.seconds, MIN_REFRESH_SECONDS.timeline),
          })}
        </p>
      ) : null}
      <TimelineList
        key={canonical}
        {...props}
        query={query}
        filtersOn={filtersOn}
        onClear={() => navigate(screen.path)}
        onIssues={setIssues}
        onForbidden={onForbidden}
      />
    </section>
  )
}

/** The tabs: links to the same page with a tab's presets (bookmarkable, Back works). */
function TimelineTabs(props: {
  readonly screen: TableTimelineScreen
  readonly query: TimelineQuery
}): ReactElement {
  const { t } = useStrutvane()
  const { screen, query } = props
  const current = activeTab(screen, query.filters)
  return (
    <nav aria-label={t('ui.screen.tabs', { screen: screen.title })} data-sv-part="screen-tabs">
      <ul>
        {(screen.tabs ?? []).map((tab) => {
          const s = timelineSearch(screen, {
            ...query,
            filters: filtersForTab(screen, query.filters, tab.id),
          })
          return (
            <li key={tab.id}>
              <Link
                to={s === '' ? screen.path : `${screen.path}?${s}`}
                aria-current={tab.id === current ? 'page' : undefined}
                data-sv-part="screen-tab"
              >
                {tab.label}
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

/** Where an issue points: its first path segment or its field, when that is a filter param. */
function issueParam(issue: ValidationIssue): string | undefined {
  const first = issue.path[0]
  if (typeof first === 'string') return first
  return issue.field === '' ? undefined : issue.field.split('.')[0]
}

/** The filter form: one control per declared filter, the time range, Apply and Clear. */
function TimelineFilters(props: {
  readonly screen: TableTimelineScreen
  readonly query: TimelineQuery
  readonly issues: readonly ValidationIssue[]
  readonly onApply: (next: TimelineQuery) => void
  readonly onClear: (() => void) | undefined
}): ReactElement | null {
  const { t } = useStrutvane()
  const { Button, Field, Input, Select } = useSkins()
  const ids = useId()
  const { screen, query } = props
  const [draft, setDraft] = useState<Record<string, string>>({ ...query.filters })
  // The URL changed (a tab, Back, a drill-down link): the form shows the new state.
  const shown = useRef(timelineSearch(screen, query))
  const now = timelineSearch(screen, query)
  if (shown.current !== now) {
    shown.current = now
    setDraft({ ...query.filters })
  }
  const range = screen.timeRange
  if (screen.filters.length === 0 && range === undefined) return null
  const apply = (filters: Record<string, string>, nextRange = query.range) =>
    props.onApply({ filters, ...(nextRange !== undefined ? { range: nextRange } : {}) })
  const submit = (event: FormEvent) => {
    event.preventDefault()
    apply(draft)
  }
  const errorFor = (filter: ScreenFilter) =>
    props.issues.find((issue) => issueParam(issue) === filter.param)?.message
  return (
    <form
      onSubmit={submit}
      aria-label={t('ui.screen.filters')}
      data-sv-part="screen-filters"
      noValidate
    >
      {screen.filters.map((filter) => {
        const id = `${ids}-${filter.param}`
        const error = errorFor(filter)
        const errorId = `${id}-error`
        const control =
          filter.kind === 'enum' ? (
            <Select
              id={id}
              name={filter.param}
              value={draft[filter.param] ?? ''}
              aria-invalid={error !== undefined || undefined}
              aria-describedby={error !== undefined ? errorId : undefined}
              onChange={(e) => {
                const next = { ...draft, [filter.param]: e.target.value }
                setDraft(next)
                apply(next)
              }}
            >
              <option value="">{t('ui.screen.filterAny')}</option>
              {filter.options.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          ) : (
            <Input
              id={id}
              name={filter.param}
              type="search"
              maxLength={filter.maxLength}
              value={draft[filter.param] ?? ''}
              aria-invalid={error !== undefined || undefined}
              aria-describedby={error !== undefined ? errorId : undefined}
              onChange={(e) => setDraft({ ...draft, [filter.param]: e.target.value })}
            />
          )
        return (
          <Field
            key={filter.param}
            label={filter.label}
            htmlFor={id}
            required={false}
            name={filter.param}
            {...(error !== undefined ? { error, errorId } : {})}
          >
            {control}
          </Field>
        )
      })}
      {range !== undefined ? (
        <Field
          label={t('ui.screen.timeRange')}
          htmlFor={`${ids}-range`}
          name="range"
          required={false}
        >
          <Select
            id={`${ids}-range`}
            value={query.range ?? ''}
            onChange={(e) => apply(draft, e.target.value === '' ? undefined : e.target.value)}
          >
            <option value="">{t('ui.screen.allTime')}</option>
            {range.presets.map((preset) => (
              <option key={preset} value={preset}>
                <PeriodName period={preset} />
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      {screen.filters.some((f) => f.kind === 'text') ? (
        <Button type="submit">{t('ui.screen.applyFilters')}</Button>
      ) : null}
      {props.onClear ? (
        <Button type="button" variant="ghost" onClick={props.onClear}>
          {t('ui.screen.clearFilters')}
        </Button>
      ) : null}
    </form>
  )
}

/**
 * A period's name: "Last 30 days" (`ui.screen.periodValue`).
 *
 * @example
 * <PeriodName period="30d" />
 */
export function PeriodName(props: { readonly period: string }): string {
  const { t } = useStrutvane()
  return periodName(t, props.period)
}

/** "Last 30 days" for `30d`, via the catalog. */
export function periodName(
  t: (key: string, params?: Record<string, string | number>) => string,
  period: string,
): string {
  const count = Number(period.slice(0, -1))
  return t('ui.screen.periodValue', { unit: period.slice(-1), count, period })
}

interface ListProps extends TableTimelineProps {
  readonly query: TimelineQuery
  readonly filtersOn: boolean
  readonly onClear: () => void
  readonly onIssues: (issues: readonly ValidationIssue[]) => void
  readonly onForbidden: () => void
}

/** The list for one filter state (re-mounted when it changes). */
function TimelineList(props: ListProps): ReactElement {
  const { screen, client, query } = props
  const { t } = useStrutvane()
  const { Alert, Button, Skeleton } = useSkins()
  const { Empty } = useIllustrations()
  const problemText = useProblemText()
  const queryClient = useQueryClient()
  const filtersKey = timelineSearch(screen, query)
  const limit = screen.list.pageSize.default

  const first = useQuery({
    queryKey: screenKey(props.scope, screen.id, 'list', filtersKey),
    queryFn: async ({ signal }) =>
      readTimelinePage(
        await client.get(screen.list.endpoint, listParams(screen, query, { limit }), signal),
        screen.rowKey,
        limit,
      ),
    refetchInterval: pollInterval(screen.refresh?.seconds, MIN_REFRESH_SECONDS.timeline),
    refetchIntervalInBackground: false,
    ...SCREEN_QUERY_OPTIONS,
  })
  useBackOffRetry(
    first.error,
    first.errorUpdatedAt,
    first.refetch,
    MIN_REFRESH_SECONDS.timeline * 1000,
  )

  // The rows on screen: the first page, merged with each poll (new rows on top), plus older pages.
  const [rows, setRows] = useState<readonly ScreenRow[]>([])
  const [older, setOlder] = useState<{ readonly cursor?: string; readonly hasMore: boolean }>()
  const [olderError, setOlderError] = useState<Problem>()
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [added, setAdded] = useState(0)
  // A poll that shares no row with the screen while the server has more: entries in between were
  // not fetched. Never merged silently; "Show the latest" restarts from that page.
  const [skipped, setSkipped] = useState<TimelinePage>()
  // More than MAX_TIMELINE_ROWS rows: the oldest were dropped, so "Load older" can't continue.
  const [capped, setCapped] = useState(false)
  const seenUpdate = useRef(0)
  const startFrom = useCallback((page: TimelinePage) => {
    setRows(page.rows.slice(0, MAX_TIMELINE_ROWS))
    setOlder({ hasMore: page.hasMore, ...(page.nextCursor ? { cursor: page.nextCursor } : {}) })
    setAdded(0)
    setSkipped(undefined)
    setCapped(false)
  }, [])
  useEffect(() => {
    const page = first.data
    if (page === undefined || seenUpdate.current === first.dataUpdatedAt) return
    const initial = seenUpdate.current === 0
    seenUpdate.current = first.dataUpdatedAt
    // The chain of older pages starts at the FIRST load's cursor; polls never move it.
    if (initial) {
      startFrom(page)
      return
    }
    const fresh = uniqueRows(page.rows, screen.rowKey)
    const shownKeys = new Set(rows.map((row) => rowKeyText(readDataKey(row, screen.rowKey))))
    const overlaps = fresh.some((row) => shownKeys.has(rowKeyText(readDataKey(row, screen.rowKey))))
    if (page.hasMore && !overlaps && rows.length > 0) {
      setSkipped(page)
      return
    }
    const merged = mergeRows(rows, fresh, screen.rowKey)
    setAdded(merged.length - rows.length)
    if (merged.length > MAX_TIMELINE_ROWS) {
      setRows(merged.slice(0, MAX_TIMELINE_ROWS))
      setCapped(true)
      setOlder({ hasMore: false })
    } else setRows(merged)
  }, [first.data, first.dataUpdatedAt, screen.rowKey, rows, startFrom])

  const problem = problemOf(first.error)
  const { onIssues, onForbidden } = props
  useEffect(() => {
    if (problem === undefined) return
    if (problem.status === 403 || problem.status === 404) onForbidden()
    else if (problem.status === 400 || problem.status === 422) onIssues(problemIssues(problem))
  }, [problem, onIssues, onForbidden])

  const loadOlder = async () => {
    if (older?.cursor === undefined || loadingOlder) return
    setLoadingOlder(true)
    setOlderError(undefined)
    try {
      const cursor = older.cursor
      // Through the query cache, so a 401 opens "sign in again" like every other request.
      const page: TimelinePage = await queryClient.fetchQuery({
        queryKey: screenKey(props.scope, screen.id, 'older', filtersKey, cursor),
        queryFn: async ({ signal }) =>
          readTimelinePage(
            await client.get(
              screen.list.endpoint,
              listParams(screen, query, { limit, cursor }),
              signal,
            ),
            screen.rowKey,
            limit,
          ),
        staleTime: Number.POSITIVE_INFINITY,
        ...SCREEN_QUERY_OPTIONS,
      })
      const next = uniqueRows([...rows, ...page.rows], screen.rowKey)
      if (next.length > MAX_TIMELINE_ROWS) {
        setRows(next.slice(0, MAX_TIMELINE_ROWS))
        setCapped(true)
        setOlder({ hasMore: false })
      } else {
        setRows(next)
        setOlder({ hasMore: page.hasMore, ...(page.nextCursor ? { cursor: page.nextCursor } : {}) })
      }
    } catch (error) {
      setOlderError(problemOf(error))
    } finally {
      setLoadingOlder(false)
    }
  }

  // The selected row (by key) for the detail panel.
  const [selected, setSelected] = useState<string>()
  const opener = useRef<HTMLElement | null>(null)
  const close = useCallback(() => {
    setSelected(undefined)
    opener.current?.focus()
  }, [])

  let banner: string | undefined
  if (problem !== undefined && problem.status !== 403 && problem.status !== 404) {
    const placed =
      (problem.status === 400 || problem.status === 422) &&
      problemIssues(problem).some((issue) =>
        screen.filters.some((f) => f.param === issueParam(issue)),
      )
    if (!placed) banner = problemText(problem)
  }
  const showRetry =
    problem !== undefined &&
    (problem.status === 429 || problem.status === 0 || problem.status >= 500)

  const status = first.isPending
    ? t('ui.screen.loading')
    : rows.length === 0 && problem !== undefined
      ? ''
      : `${t('ui.screen.showing', { count: rows.length })}${
          added > 0 ? ` ${t('ui.screen.newEntries', { count: added })}` : ''
        }`

  let body: ReactNode
  if (first.isPending)
    body = (
      <div aria-busy="true">
        <Skeleton lines={5} />
      </div>
    )
  else if (rows.length === 0 && problem === undefined)
    body = (
      <div data-sv-part="empty">
        <Empty />
        <p>{props.filtersOn ? t('ui.screen.emptyFiltered') : t('ui.screen.empty')}</p>
        {props.filtersOn ? (
          <Button onClick={props.onClear}>{t('ui.screen.clearFilters')}</Button>
        ) : null}
      </div>
    )
  else if (rows.length > 0)
    body = (
      <TimelineTable
        screen={screen}
        screens={props.screens}
        rows={rows}
        selected={selected}
        onOpen={(key, button) => {
          opener.current = button
          setSelected(key)
        }}
      />
    )

  const selectedRow =
    selected === undefined
      ? undefined
      : rows.find((row) => rowKeyText(readDataKey(row, screen.rowKey)) === selected)

  return (
    <div data-sv-part="screen-body">
      {banner !== undefined ? (
        <Alert tone={isBackOff(problem) ? 'warning' : 'danger'} role="alert">
          {banner}{' '}
          {showRetry ? (
            <Button size="sm" onClick={() => void first.refetch()}>
              {t('ui.screen.retry')}
            </Button>
          ) : null}
        </Alert>
      ) : null}
      {skipped !== undefined ? (
        <Alert tone="info" role="status" data-sv-part="screen-skipped">
          {t('ui.screen.skipped')}{' '}
          <Button size="sm" onClick={() => startFrom(skipped)}>
            {t('ui.screen.showLatest')}
          </Button>
        </Alert>
      ) : null}
      {capped ? (
        <p data-sv-part="screen-capped">{t('ui.screen.capped', { count: MAX_TIMELINE_ROWS })}</p>
      ) : null}
      <p role="status" aria-live="polite" data-sv-part="screen-status">
        {status}
      </p>
      <div data-sv-part="screen-layout">
        {body}
        {selected !== undefined && screen.detail !== undefined ? (
          <TimelineDetail
            key={selected}
            {...props}
            rowKeyValue={selected}
            row={selectedRow}
            onClose={close}
          />
        ) : null}
      </div>
      {olderError !== undefined ? (
        <Alert tone="danger" role="alert">
          {problemText(olderError)}
        </Alert>
      ) : null}
      {older?.hasMore === true && rows.length > 0 ? (
        <Button disabled={loadingOlder} onClick={() => void loadOlder()} data-sv-part="screen-more">
          {loadingOlder
            ? t('ui.screen.loading')
            : screen.list.order === 'newest-first'
              ? t('ui.screen.loadOlder')
              : t('ui.screen.loadMore')}
        </Button>
      ) : null}
    </div>
  )
}

/** The table of rows: the declared columns, then Details and row links. */
function TimelineTable(props: {
  readonly screen: TableTimelineScreen
  readonly screens: readonly UiScreen[]
  readonly rows: readonly ScreenRow[]
  readonly selected: string | undefined
  readonly onOpen: (key: string, button: HTMLElement) => void
}): ReactElement {
  const { screen } = props
  const { t } = useStrutvane()
  const { Button, Table } = useSkins()
  const rowLinks = (screen.links ?? []).filter((link) => link.from === 'row')
  const hasActions = screen.detail !== undefined || rowLinks.length > 0
  return (
    <Table
      density="default"
      regionProps={{
        tabIndex: 0,
        role: 'region',
        'aria-label': t('ui.screen.tableRegion', { screen: screen.title }),
      }}
      tableProps={{}}
    >
      <caption>{screen.title}</caption>
      <thead>
        <tr>
          {screen.columns.map((column) => (
            <th key={column.key} scope="col">
              {column.label}
            </th>
          ))}
          {hasActions ? <th scope="col">{t('ui.screen.actions')}</th> : null}
        </tr>
      </thead>
      <tbody>
        {props.rows.map((row) => {
          const key = rowKeyText(readDataKey(row, screen.rowKey)) ?? ''
          return (
            <tr key={key} aria-selected={props.selected === key || undefined}>
              {screen.columns.map((column) => (
                <td key={column.key}>
                  <ScreenValue
                    value={readDataKey(row, column.key)}
                    format={column.format}
                    place="cell"
                    label={column.label}
                  />
                </td>
              ))}
              {hasActions ? (
                <td>
                  {screen.detail !== undefined ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={t('ui.screen.openNamed', { row: key })}
                      aria-expanded={props.selected === key}
                      onClick={(e) => props.onOpen(key, e.currentTarget)}
                    >
                      {t('ui.screen.open')}
                    </Button>
                  ) : null}
                  {rowLinks.map((link) => {
                    const href = linkHref(link, row, props.screens)
                    return href === undefined ? null : (
                      <Link key={link.label} to={href} data-sv-part="screen-link">
                        {link.label}
                      </Link>
                    )
                  })}
                </td>
              ) : null}
            </tr>
          )
        })}
      </tbody>
    </Table>
  )
}

/** The detail panel beside the table (a drawer on narrow screens, by the design). */
function TimelineDetail(
  props: ListProps & {
    readonly rowKeyValue: string
    readonly row: ScreenRow | undefined
    readonly onClose: () => void
  },
): ReactElement {
  const { screen, client } = props
  const { t } = useStrutvane()
  const { Alert, Button, Skeleton } = useSkins()
  const problemText = useProblemText()
  const headingId = useId()
  const detail = screen.detail
  // L8: the placeholder is filled only with a usable key; otherwise nothing is requested.
  const endpoint =
    detail === undefined
      ? undefined
      : fillEndpoint(detail.endpoint, screen.rowKey, props.rowKeyValue)
  const query = useQuery({
    queryKey: screenKey(props.scope, screen.id, 'detail', props.rowKeyValue),
    enabled: endpoint !== undefined,
    ...SCREEN_QUERY_OPTIONS,
    queryFn: async ({ signal }) => readDetailRow(await client.get(endpoint ?? '', {}, signal)),
  })
  useBackOffRetry(
    query.error,
    query.errorUpdatedAt,
    query.refetch,
    MIN_REFRESH_SECONDS.timeline * 1000,
  )
  const panel = useRef<HTMLElement>(null)
  useEffect(() => {
    panel.current?.focus()
  }, [])
  const problem = problemOf(query.error)
  let content: ReactNode
  if (endpoint === undefined)
    content = (
      <Alert tone="danger" role="alert">
        {t('ui.screen.rowInvalid')}
      </Alert>
    )
  else if (query.isPending) content = <Skeleton lines={4} />
  else if (problem !== undefined)
    content = (
      <Alert tone={problem.status === 404 ? 'info' : 'danger'} role="alert">
        {problem.status === 404 ? t('ui.screen.rowGone') : problemText(problem)}
      </Alert>
    )
  else if (query.data !== undefined) {
    const row = query.data
    const links = (screen.links ?? []).filter((link) => link.from === 'detail')
    const hrefs = links.flatMap((link) => {
      const href = linkHref(link, row, props.screens)
      return href === undefined ? [] : [{ label: link.label, href }]
    })
    content = (
      <>
        <dl data-sv-part="screen-fields">
          {(detail?.fields ?? [])
            .filter((field) => fieldVisible(field, row))
            .map((field) => (
              <div key={field.key} data-sv-part="screen-field">
                <dt>{field.label}</dt>
                <dd>
                  <ScreenValue
                    value={readDataKey(row, field.key)}
                    format={field.format}
                    place="detail"
                    label={field.label}
                  />
                </dd>
              </div>
            ))}
        </dl>
        {hrefs.length > 0 ? (
          <nav aria-label={t('ui.screen.related')} data-sv-part="screen-links">
            <ul>
              {hrefs.map((link) => (
                <li key={link.label}>
                  <Link to={link.href}>{link.label}</Link>
                </li>
              ))}
            </ul>
          </nav>
        ) : null}
      </>
    )
  }
  return (
    <aside
      ref={panel}
      tabIndex={-1}
      aria-labelledby={headingId}
      data-sv-part="screen-detail"
      onKeyDown={(e) => {
        if (e.key === 'Escape') props.onClose()
      }}
    >
      <h2 id={headingId}>{t('ui.screen.detail')}</h2>
      <Button size="sm" variant="ghost" onClick={props.onClose}>
        {t('ui.screen.closeDetail')}
      </Button>
      {content}
    </aside>
  )
}
