// @vitest-environment jsdom
// RFC-0016 step 2: the `widget-grid` screen inside <StrutvaneApp>, against a fake server that
// answers like dashboards 0.1: layout, stat/line/bar/table cards, the page period control derived
// from the widgets' shared periods (§8 answer 6), at most 4 widget requests at once, and the
// per-card states (404 removes the card, 422 period_not_allowed falls back, kind mismatch).
import { render, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { StrutvaneApp } from '../src/react/StrutvaneApp.tsx'
import {
  defaultWidgets,
  LAYOUT_PATH,
  problem,
  type ScreenServer,
  screenServer,
  type WidgetDef,
} from './fixtures/screen-server.ts'
import { axeViolations } from './helpers.tsx'

beforeEach(() => window.history.replaceState(null, '', '/'))
afterEach(() => window.history.replaceState(null, '', '/'))

const app = (server: ScreenServer, path = '/dashboards/sales') => {
  window.history.replaceState(null, '', path)
  return render(
    <StrutvaneApp apiUrl="/api" appName="Northwind" fetch={server.fetch} tenancy={false} />,
  )
}

const widgetCalls = (server: ScreenServer, name?: string) =>
  server.calls.filter((c) => c.startsWith(`GET ${LAYOUT_PATH}/widgets/${name ?? ''}`))
const layoutCalls = (server: ScreenServer) => server.calls.filter((c) => c === `GET ${LAYOUT_PATH}`)
const card = (label: string) =>
  screen
    .getByRole('heading', { level: 2, name: label })
    .closest('[data-sv-part="widget"]') as HTMLElement

const ready = async () => {
  await screen.findByRole('heading', { level: 1, name: 'Sales' }, { timeout: 3000 })
  await waitFor(() => expect(screen.getByText('1,234.50')).toBeInTheDocument(), { timeout: 3000 })
}

describe('widget-grid', () => {
  it('draws stat, line, bar and table cards from the layout; a11y data tables; axe', async () => {
    const server = screenServer()
    const { container } = app(server)
    await ready()
    // stat: value + change with an arrow AND words (never colour alone)
    expect(within(card('Revenue')).getByText('Up 23.5% on the previous period')).toBeInTheDocument()
    expect(within(card('Revenue')).getByText('Paid invoices')).toBeInTheDocument()
    // line: an SVG polyline per run of values (the null bucket breaks the line) + a hidden table
    await waitFor(() => expect(card('Sign-ups').querySelectorAll('polyline')).toHaveLength(2))
    expect(card('Sign-ups').querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
    const data = within(card('Sign-ups')).getByRole('table', { name: 'Sign-ups: data' })
    expect(within(data).getAllByRole('row')).toHaveLength(5)
    expect(within(data).getByText('—')).toBeInTheDocument()
    // bar: one rect per value, negative values below the zero line
    await waitFor(() => expect(card('Orders').querySelectorAll('rect')).toHaveLength(2))
    // table: rows, a null key, "and more"
    await waitFor(() => expect(within(card('Top customers')).getByText('Acme')).toBeInTheDocument())
    expect(within(card('Top customers')).getByText('(none)')).toBeInTheDocument()
    expect(within(card('Top customers')).getByText('and more')).toBeInTheDocument()
    // the grid column comes from the contract
    expect(card('Revenue').style.gridColumn).toBe('span 4')
    expect(await axeViolations(container)).toEqual([])
  })

  it('one page period control from the shared periods; widgets follow it via ?period=', async () => {
    const server = screenServer()
    app(server)
    await ready()
    const select = screen.getByLabelText('Period') as HTMLSelectElement
    expect([...select.options].map((o) => o.textContent)).toEqual(['Last 30 days', 'Last 7 days'])
    expect(widgetCalls(server, 'revenue')[0]).toBe(`GET ${LAYOUT_PATH}/widgets/revenue?period=30d`)
    // A widget without periods gets no period parameter.
    expect(widgetCalls(server, 'top')[0]).toBe(`GET ${LAYOUT_PATH}/widgets/top`)
    // Sign-ups also offers "Last year": it keeps a small control of its own.
    expect(screen.getByLabelText('Period for Sign-ups')).toBeInTheDocument()
    expect(screen.queryByLabelText('Period for Revenue')).toBeNull()
    await userEvent.setup().selectOptions(select, '7d')
    await waitFor(() => expect(window.location.search).toBe('?period=7d'))
    await waitFor(() =>
      expect(widgetCalls(server, 'revenue')).toContain(
        `GET ${LAYOUT_PATH}/widgets/revenue?period=7d`,
      ),
    )
    expect(widgetCalls(server, 'orders')).toContain(`GET ${LAYOUT_PATH}/widgets/orders?period=7d`)
    await userEvent.setup().selectOptions(screen.getByLabelText('Period for Sign-ups'), '1y')
    await waitFor(() =>
      expect(widgetCalls(server, 'signups')).toContain(
        `GET ${LAYOUT_PATH}/widgets/signups?period=1y`,
      ),
    )
  })

  it('no shared period: no page control, each widget with several periods has its own', async () => {
    const server = screenServer()
    server.widgets = [
      { ...(defaultWidgets()[0] as WidgetDef), periods: ['30d', '7d'] },
      { ...(defaultWidgets()[1] as WidgetDef), periods: ['1y', '12w'] },
    ]
    app(server, '/dashboards/sales?period=1y')
    await ready()
    expect(screen.queryByLabelText('Period')).toBeNull()
    expect(screen.getByLabelText('Period for Revenue')).toBeInTheDocument()
    expect(widgetCalls(server, 'signups')[0]).toBe(`GET ${LAYOUT_PATH}/widgets/signups?period=1y`)
  })

  it('at most 4 widget requests at once', async () => {
    const server = screenServer()
    server.widgetDelay = 30
    server.widgets = Array.from({ length: 10 }, (_, i) => ({
      ...(defaultWidgets()[0] as WidgetDef),
      name: `w${i}`,
      label: `Widget ${i}`,
    }))
    app(server)
    await screen.findByRole('heading', { level: 1, name: 'Sales' }, { timeout: 3000 })
    await waitFor(() => expect(widgetCalls(server)).toHaveLength(10), { timeout: 4000 })
    await waitFor(() => expect(screen.getAllByText('1,234.50')).toHaveLength(10), { timeout: 4000 })
    expect(server.peakInFlight).toBeLessThanOrEqual(4)
    expect(server.peakInFlight).toBeGreaterThan(1)
  })

  it('a widget 404 removes its card and re-reads the layout once', async () => {
    const server = screenServer()
    server.respond = (url) =>
      url.pathname.endsWith('/widgets/orders') ? problem(404, 'not_found') : undefined
    app(server)
    await ready()
    await waitFor(() =>
      expect(screen.queryByRole('heading', { level: 2, name: 'Orders' })).toBeNull(),
    )
    await waitFor(() => expect(layoutCalls(server)).toHaveLength(2))
    // The re-read layout still lists it (cached on the server): it stays gone, no loop.
    await new Promise((r) => setTimeout(r, 200))
    expect(layoutCalls(server)).toHaveLength(2)
    expect(screen.getByRole('heading', { level: 2, name: 'Revenue' })).toBeInTheDocument()
  })

  it('422 period_not_allowed falls back to the widget’s default period', async () => {
    const server = screenServer()
    server.respond = (url) =>
      url.pathname.endsWith('/widgets/revenue') && url.searchParams.get('period') === '7d'
        ? problem(422, 'period_not_allowed')
        : undefined
    app(server, '/dashboards/sales?period=7d')
    await ready()
    expect(widgetCalls(server, 'revenue')).toEqual([
      `GET ${LAYOUT_PATH}/widgets/revenue?period=7d`,
      `GET ${LAYOUT_PATH}/widgets/revenue?period=30d`,
    ])
  })

  it('data that does not fit the display, a 4xx and a 5xx stay on their card', async () => {
    const server = screenServer()
    server.respond = (url) => {
      if (url.pathname.endsWith('/widgets/orders'))
        return problem(422, 'too_many_rows', { detail: 'The table has more rows than allowed.' })
      if (url.pathname.endsWith('/widgets/top'))
        return problem(500, 'internal_error', { detail: 'SECRET' })
      return undefined
    }
    server.widgets = defaultWidgets().map((w) =>
      w.name === 'signups'
        ? { ...w, data: { kind: 'stat', value: 1, previous: null, change: null } }
        : w,
    )
    app(server)
    await ready()
    await waitFor(() =>
      expect(within(card('Sign-ups')).getByRole('alert')).toHaveTextContent(
        'This widget could not be shown.',
      ),
    )
    expect(within(card('Orders')).getByRole('alert')).toHaveTextContent(
      'The table has more rows than allowed.',
    )
    await waitFor(
      () =>
        expect(within(card('Top customers')).getByRole('alert')).toHaveTextContent(
          'Something went wrong on our side.',
        ),
      { timeout: 4000 },
    )
    expect(document.body.textContent).not.toMatch(/SECRET/)
    expect(screen.getByText('1,234.50')).toBeInTheDocument()
  })

  it('empty values: stat null → em dash; all-null trend and empty table → "No data"', async () => {
    const server = screenServer()
    server.widgets = [
      {
        ...(defaultWidgets()[0] as WidgetDef),
        data: { kind: 'stat', value: null, previous: null, change: null },
      },
      {
        ...(defaultWidgets()[1] as WidgetDef),
        data: {
          kind: 'trend',
          interval: 'day',
          points: [{ start: '2026-12-13T00:00:00.000Z', value: null }],
        },
      },
      {
        ...(defaultWidgets()[3] as WidgetDef),
        data: { kind: 'table', groupBy: 'x', rows: [], truncated: false },
      },
    ]
    app(server)
    await screen.findByRole('heading', { level: 1, name: 'Sales' }, { timeout: 3000 })
    await waitFor(() => expect(within(card('Revenue')).getByText('—')).toBeInTheDocument())
    await waitFor(() =>
      expect(within(card('Sign-ups')).getByText('No data for this period.')).toBeInTheDocument(),
    )
    await waitFor(() =>
      expect(
        within(card('Top customers')).getByText('No data for this period.'),
      ).toBeInTheDocument(),
    )
  })

  it.each([403, 404])('layout %i → the "not found or no access" page', async (status) => {
    const server = screenServer()
    server.respond = (url) =>
      url.pathname === LAYOUT_PATH ? problem(status, 'not_found') : undefined
    app(server)
    expect(
      await screen.findByText('This page does not exist, or you do not have access to it.'),
    ).toBeInTheDocument()
    expect(widgetCalls(server)).toEqual([])
  })

  it('a layout with no widgets says so', async () => {
    const server = screenServer()
    server.widgets = []
    app(server)
    expect(
      await screen.findByText(
        'There is nothing on this dashboard you can see.',
        {},
        { timeout: 3000 },
      ),
    ).toBeInTheDocument()
  })

  it('a 503 layout shows "unavailable" with Retry', async () => {
    const server = screenServer()
    let down = true
    server.respond = (url) =>
      url.pathname === LAYOUT_PATH && down ? problem(503, 'service_unavailable') : undefined
    app(server)
    const alert = await screen.findByRole('alert', {}, { timeout: 3000 })
    expect(alert).toHaveTextContent(/unavailable/i)
    down = false
    await userEvent.setup().click(within(alert).getByRole('button', { name: 'Retry' }))
    await ready()
  })

  it('labels, descriptions and table keys with HTML stay text', async () => {
    const server = screenServer()
    const payload = '<img src=x onerror=alert(1)><script>alert(1)</script>'
    server.widgets = [
      {
        ...(defaultWidgets()[0] as WidgetDef),
        label: `Revenue ${payload}`.slice(0, 80),
        description: payload,
      },
      {
        ...(defaultWidgets()[3] as WidgetDef),
        data: { kind: 'table', groupBy: 'x', rows: [{ key: payload, value: 1 }], truncated: false },
      },
    ]
    const { container } = app(server)
    await screen.findByRole('heading', { level: 1, name: 'Sales' }, { timeout: 3000 })
    await waitFor(() => expect(screen.getAllByText(payload).length).toBe(2))
    expect(container.querySelectorAll('img, script')).toHaveLength(0)
  })
})
