/**
 * `<WidgetGrid>`: the `widget-grid` admin screen (hub RFC-0016 §3.6), one dashboard per screen.
 *
 * The layout comes from the screen's layout endpoint (computed per actor: a widget the actor may
 * not read is simply not in it). Each widget is then fetched on its own from its `href`, at most
 * {@link MAX_CONCURRENT_WIDGETS} at a time, so one slow or forbidden widget never blanks the page.
 *
 * Period control (§8 answer 6): the page header offers the periods EVERY widget with periods lists
 * (`sharedPeriods`), kept in the page's query string (`?period=30d`). A widget that lists other
 * periods too keeps a small control of its own; with no shared period there is no page control.
 *
 * Failure scenarios (§3.6 "States"):
 * - page `401` → the app's "sign in again" dialog; layout `403`/`404` → "not found or no access";
 *   a layout with no widgets → `ui.screen.noWidgets`;
 * - a widget `404` → that card goes, and the layout is read again once (the widget was hidden);
 * - `422 period_not_allowed` → the widget falls back to its default period;
 * - another `4xx` → the server's text on the card; `429`/`503` → the catalog message, asked again
 *   after `Retry-After`;
 * - data whose kind doesn't fit the widget's display → `ui.screen.widgetError`;
 * - `stat` with `value: null` → an em dash; a trend whose points are all `null` → `ui.screen.noData`.
 *
 * @module
 */
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  type ReactElement,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  createLimiter,
  type GridWidget,
  type Limiter,
  readGridLayout,
  readWidgetValue,
  type ScreenClient,
  ScreenProblemError,
  sharedPeriods,
  type WidgetValue,
} from '../core/screen-client.ts'
import {
  EMPTY_VALUE,
  formatWidgetValue,
  truncateText,
  visibleControls,
} from '../core/screen-format.ts'
import type { WidgetGridScreen } from '../core/screens.ts'
import { TrendChart } from './charts.tsx'
import { useStrutvane } from './context.ts'
import { useIllustrations, useSkins } from './design-hooks.ts'
import { PageHeading } from './PageHeading.tsx'
import { useRouter } from './router.tsx'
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
import { periodName } from './TableTimeline.tsx'

/** Most widget requests in flight at once (dashboards' default `maxConcurrent`). */
export const MAX_CONCURRENT_WIDGETS = 4

/** The page's query parameter that keeps the chosen period. */
export const PERIOD_QUERY_PARAM = 'period'

/** Props of {@link WidgetGrid}. */
export interface WidgetGridProps {
  readonly screen: WidgetGridScreen
  readonly client: ScreenClient
  /** The query-key scope: actor id and tenant. */
  readonly scope: readonly string[]
  /** What a 403/404 from the layout shows: the app's "not found or no access" page. */
  readonly notFound: ReactNode
}

/** The dashboard page. */
export function WidgetGrid(props: WidgetGridProps): ReactElement {
  const { screen, client } = props
  const { t } = useStrutvane()
  const { Alert, Button, Select, Skeleton } = useSkins()
  const { Empty } = useIllustrations()
  const problemText = useProblemText()
  const { search, navigate } = useRouter()
  const titleId = useId()
  const periodId = useId()
  const queryClient = useQueryClient()
  const layoutKey = screenKey(props.scope, screen.id, 'layout')
  const layout = useQuery({
    queryKey: layoutKey,
    queryFn: async ({ signal }) =>
      readGridLayout(await client.get(screen.layout.endpoint, {}, signal)),
    ...SCREEN_QUERY_OPTIONS,
  })
  useBackOffRetry(
    layout.error,
    layout.errorUpdatedAt,
    layout.refetch,
    MIN_REFRESH_SECONDS.grid * 1000,
  )
  const limiter = useRef<Limiter>(createLimiter(MAX_CONCURRENT_WIDGETS))
  // Widgets that answered 404 (hidden for this actor): their card goes; the layout is read again
  // once, never in a loop.
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set())
  const reread = useRef(false)
  const layoutKeyText = JSON.stringify(layoutKey)
  const onGone = useCallback(
    (name: string) => {
      setGone((g) => (g.has(name) ? g : new Set([...g, name])))
      if (!reread.current) {
        reread.current = true
        void queryClient.invalidateQueries({ queryKey: JSON.parse(layoutKeyText) as unknown[] })
      }
    },
    [queryClient, layoutKeyText],
  )

  const widgets = useMemo(
    () => (layout.data?.widgets ?? []).filter((w) => !gone.has(w.name)),
    [layout.data, gone],
  )
  const shared = useMemo(() => sharedPeriods(widgets), [widgets])
  const asked = new URLSearchParams(search).get(PERIOD_QUERY_PARAM)
  const pagePeriod = asked !== null && shared.includes(asked) ? asked : shared[0]

  const problem = problemOf(layout.error)
  if (problem !== undefined && (problem.status === 403 || problem.status === 404))
    return <>{props.notFound}</>

  let body: ReactNode
  if (layout.isPending)
    body = (
      <div aria-busy="true">
        <Skeleton lines={6} />
      </div>
    )
  else if (problem !== undefined)
    body = (
      <Alert tone={isBackOff(problem) ? 'warning' : 'danger'} role="alert">
        {problemText(problem)}{' '}
        <Button size="sm" onClick={() => void layout.refetch()}>
          {t('ui.screen.retry')}
        </Button>
      </Alert>
    )
  else if (widgets.length === 0)
    body = (
      <div data-sv-part="empty">
        <Empty />
        <p>{t('ui.screen.noWidgets')}</p>
      </div>
    )
  else
    body = (
      <div data-sv-part="widget-grid">
        {widgets.map((widget) => (
          <WidgetCard
            key={widget.name}
            {...props}
            widget={widget}
            limiter={limiter.current}
            pagePeriod={pagePeriod}
            shared={shared}
            onGone={onGone}
          />
        ))}
      </div>
    )

  const control =
    shared.length > 0 && pagePeriod !== undefined ? (
      <span data-sv-part="screen-period">
        <label htmlFor={periodId}>{t('ui.screen.period')}</label>{' '}
        <Select
          id={periodId}
          value={pagePeriod}
          onChange={(e) => {
            const next = new URLSearchParams(search)
            next.set(PERIOD_QUERY_PARAM, e.target.value)
            navigate(`${screen.path}?${next.toString()}`, { replace: true })
          }}
        >
          {shared.map((p) => (
            <option key={p} value={p}>
              {periodName(t, p)}
            </option>
          ))}
        </Select>
      </span>
    ) : null

  return (
    <section aria-labelledby={titleId} data-sv-part="screen" data-sv-screen-type="widget-grid">
      <PageHeading
        title={screen.title}
        titleId={titleId}
        actions={control}
        {...(screen.description !== undefined
          ? { meta: <p data-sv-part="screen-description">{screen.description}</p> }
          : {})}
      />
      {body}
    </section>
  )
}

interface CardProps extends WidgetGridProps {
  readonly widget: GridWidget
  readonly limiter: Limiter
  readonly pagePeriod: string | undefined
  readonly shared: readonly string[]
  readonly onGone: (name: string) => void
}

/** One widget: its own request, states, period control and drawing. */
function WidgetCard(props: CardProps): ReactElement {
  const { widget, client, screen } = props
  const { t } = useStrutvane()
  const { Alert, Button, Card, Select, Skeleton } = useSkins()
  const problemText = useProblemText()
  const controlId = useId()
  // The widget's own choice, when it lists periods the page control doesn't offer.
  const [own, setOwn] = useState<string>()
  // `period_not_allowed`: the server refused the asked period; use the widget's default.
  const [fallback, setFallback] = useState(false)
  const pageApplies = props.pagePeriod !== undefined && widget.periods.includes(props.pagePeriod)
  const ownControl =
    widget.periods.length > 1 &&
    (props.shared.length === 0 || widget.periods.some((p) => !props.shared.includes(p)))
  const wanted = own ?? (pageApplies ? props.pagePeriod : widget.periods[0])
  const period = fallback ? widget.periods[0] : wanted
  // A new page period replaces the widget's own choice and clears a fallback.
  const lastPage = useRef(props.pagePeriod)
  if (lastPage.current !== props.pagePeriod) {
    lastPage.current = props.pagePeriod
    if (own !== undefined) setOwn(undefined)
    if (fallback) setFallback(false)
  }

  const query = useQuery({
    queryKey: screenKey(props.scope, screen.id, 'widget', widget.name, period ?? ''),
    queryFn: ({ signal }) =>
      props.limiter.run(async () =>
        readWidgetValue(
          await client.get(widget.href, period !== undefined ? { period } : {}, signal),
          widget.display,
        ),
      ),
    refetchInterval: pollInterval(screen.refresh?.seconds, MIN_REFRESH_SECONDS.grid),
    refetchIntervalInBackground: false,
    ...SCREEN_QUERY_OPTIONS,
  })
  useBackOffRetry(query.error, query.errorUpdatedAt, query.refetch, MIN_REFRESH_SECONDS.grid * 1000)
  const problem = problemOf(query.error)
  const { onGone } = props
  const notFound = problem?.status === 404
  useEffect(() => {
    if (notFound) onGone(widget.name)
  }, [notFound, onGone, widget.name])
  const periodRefused =
    problem?.status === 422 && problem.code === 'period_not_allowed' && !fallback
  useEffect(() => {
    if (periodRefused) setFallback(true)
  }, [periodRefused])

  let content: ReactNode
  if (query.isPending) content = <Skeleton lines={2} />
  else if (problem !== undefined)
    content = (
      <Alert tone={isBackOff(problem) ? 'warning' : 'danger'} role="alert">
        {query.error instanceof ScreenProblemError && query.error.local
          ? t('ui.screen.widgetError')
          : problemText(problem)}{' '}
        {problem.status >= 500 || problem.status === 0 ? (
          <Button size="sm" onClick={() => void query.refetch()}>
            {t('ui.screen.retry')}
          </Button>
        ) : null}
      </Alert>
    )
  else if (query.data !== undefined) content = <WidgetBody widget={widget} value={query.data} />

  return (
    <Card
      heading={<h2>{widget.label}</h2>}
      data-sv-part="widget"
      data-sv-widget={widget.display}
      data-sv-span={widget.span}
      // Layout geometry from the contract (1–12 columns), set through the DOM's style object
      // (CSP-safe); the design's grid decides everything else.
      style={{ gridColumn: `span ${widget.span}` }}
      aria-busy={query.isFetching || undefined}
    >
      {widget.description !== null ? (
        <p data-sv-part="widget-description">{widget.description}</p>
      ) : null}
      {ownControl && period !== undefined ? (
        <span data-sv-part="widget-period">
          <label htmlFor={controlId}>{t('ui.screen.periodNamed', { widget: widget.label })}</label>{' '}
          <Select
            id={controlId}
            value={period}
            onChange={(e) => {
              setFallback(false)
              setOwn(e.target.value)
            }}
          >
            {widget.periods.map((p) => (
              <option key={p} value={p}>
                {periodName(t, p)}
              </option>
            ))}
          </Select>
        </span>
      ) : null}
      {content}
    </Card>
  )
}

/** A widget's data, drawn by its display. */
function WidgetBody(props: {
  readonly widget: GridWidget
  readonly value: WidgetValue
}): ReactElement {
  const { t, locale } = useStrutvane()
  const { Table } = useSkins()
  const { widget, value } = props
  if (value.kind === 'stat') {
    const change = value.change
    const percent =
      change === null ? undefined : formatWidgetValue(Math.abs(change), 'percent', locale)
    return (
      <div data-sv-part="widget-stat">
        <p data-sv-part="widget-value">{formatWidgetValue(value.value, widget.format, locale)}</p>
        {percent !== undefined && change !== null ? (
          <p
            data-sv-part="widget-change"
            data-sv-trend={change > 0 ? 'up' : change < 0 ? 'down' : 'flat'}
          >
            <span aria-hidden="true">{change > 0 ? '▲ ' : change < 0 ? '▼ ' : '■ '}</span>
            {change > 0
              ? t('ui.screen.changeUp', { percent })
              : change < 0
                ? t('ui.screen.changeDown', { percent })
                : t('ui.screen.changeFlat')}
          </p>
        ) : null}
      </div>
    )
  }
  if (value.kind === 'trend') {
    if (value.points.every((p) => p.value === null))
      return <p data-sv-part="widget-empty">{t('ui.screen.noData')}</p>
    return (
      <TrendChart
        display={widget.display === 'bar' ? 'bar' : 'line'}
        points={value.points}
        label={widget.label}
        format={widget.format}
      />
    )
  }
  if (value.rows.length === 0) return <p data-sv-part="widget-empty">{t('ui.screen.noData')}</p>
  return (
    <>
      <Table
        density="compact"
        regionProps={{
          tabIndex: 0,
          role: 'region',
          'aria-label': t('ui.screen.chartData', { widget: widget.label }),
        }}
        tableProps={{}}
      >
        <caption>{widget.label}</caption>
        <thead>
          <tr>
            <th scope="col">{t('ui.screen.group')}</th>
            <th scope="col">{t('ui.screen.value')}</th>
          </tr>
        </thead>
        <tbody>
          {value.rows.map((row, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: group keys may repeat or be null; the order is the server's.
            <tr key={i}>
              <td>
                {row.key === null ? t('ui.screen.noValue') : visibleControls(truncateText(row.key))}
              </td>
              <td>
                {row.value === null
                  ? EMPTY_VALUE
                  : formatWidgetValue(row.value, widget.format, locale)}
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
      {value.truncated ? <p data-sv-part="widget-more">{t('ui.screen.andMore')}</p> : null}
    </>
  )
}
