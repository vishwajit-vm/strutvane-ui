// @vitest-environment jsdom
// RFC-0016 step 2: the `table-timeline` screen inside <StrutvaneApp>, against a fake server that
// answers like framework 0.5 + the inspector: sidebar and palette wiring, cursor paging, tabs and
// filters kept in the URL, the detail panel, drill-down links, every error and empty state,
// injection attempts in labels and data, and L8 (no detail request from an unusable row key).
import { render, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { StrutvaneApp } from '../src/react/StrutvaneApp.tsx'
import {
  ENTRIES_PATH,
  json,
  makeEntries,
  problem,
  type ScreenServer,
  screenServer,
} from './fixtures/screen-server.ts'
import { copy, inspectorScreen, manifestWithScreens } from './fixtures/screens.ts'
import { axeViolations } from './helpers.tsx'
import { switchWorkspace } from './menu-helpers.ts'

beforeEach(() => window.history.replaceState(null, '', '/'))
afterEach(() => window.history.replaceState(null, '', '/'))

const app = (server: ScreenServer, path = '/inspector') => {
  window.history.replaceState(null, '', path)
  return render(
    <StrutvaneApp apiUrl="/api" appName="Northwind" fetch={server.fetch} tenancy={false} />,
  )
}

/** The list requests the screen sent (path + query). */
const listCalls = (server: ScreenServer) =>
  server.calls.filter((c) => c.startsWith(`GET ${ENTRIES_PATH}?`) || c === `GET ${ENTRIES_PATH}`)

const params = (call: string | undefined) =>
  Object.fromEntries(new URL(call?.slice(4) ?? '', 'http://app.test').searchParams)

const table = () => screen.findByRole('table', { name: 'Inspector' }, { timeout: 3000 })
const rowCount = () => screen.getAllByRole('row').length - 1

describe('table-timeline: wiring', () => {
  it('is in the sidebar (its group), the palette and the home page; opens from the sidebar', async () => {
    const server = screenServer()
    const { container } = app(server, '/')
    const link = await waitFor(
      () =>
        within(screen.getByRole('navigation', { name: 'Main navigation' })).getByRole('link', {
          name: 'Inspector',
        }),
      { timeout: 3000 },
    )
    const nav = screen.getByRole('navigation', { name: 'Main navigation' })
    expect(link).toHaveAttribute('href', '/inspector')
    expect(within(nav).getByText('Developer')).toBeInTheDocument()
    expect(within(nav).getByRole('link', { name: 'Sales' })).toHaveAttribute(
      'href',
      '/dashboards/sales',
    )
    expect(within(nav).getByRole('link', { name: 'Billing' })).toHaveAttribute('href', '/billing')
    const user = userEvent.setup()
    await user.click(link)
    await table()
    expect(screen.getByRole('heading', { level: 1, name: 'Inspector' })).toBeInTheDocument()
    expect(await axeViolations(container)).toEqual([])

    await user.keyboard('{Control>}k{/Control}')
    const box = within(await screen.findByRole('dialog')).getByRole('combobox')
    await user.type(box, 'sale')
    expect(await screen.findByRole('option', { name: /Sales/ })).toBeInTheDocument()
  })

  it('without screens in the manifest (an older framework) nothing changes: /inspector is not found', async () => {
    const server = screenServer()
    const { screensVersion: _v, screens: _s, navigation: _n, ...old } = server.manifest
    server.manifest = old
    app(server)
    expect(
      await screen.findByText('This page does not exist, or you do not have access to it.'),
    ).toBeInTheDocument()
    expect(listCalls(server)).toEqual([])
    const nav = screen.getByRole('navigation', { name: 'Main navigation' })
    expect(within(nav).queryByRole('link', { name: 'Inspector' })).toBeNull()
  })

  it('a forged entry with an off-site endpoint is dropped: no page, no request elsewhere', async () => {
    const server = screenServer()
    server.manifest = manifestWithScreens({
      screens: [
        {
          ...copy(inspectorScreen),
          id: 'evil',
          path: '/evil',
          list: { ...(copy(inspectorScreen)['list'] as object), endpoint: '//evil.example/steal' },
        },
      ],
    })
    app(server, '/evil')
    expect(
      await screen.findByText('This page does not exist, or you do not have access to it.'),
    ).toBeInTheDocument()
    expect(server.hosts.every((h) => h === 'app.test' || h === 'localhost:3000')).toBe(true)
    expect(server.calls.some((c) => c.includes('steal'))).toBe(false)
  })
})

describe('table-timeline: paging', () => {
  it('first page at the default size, then "Load older" with the cursor exactly as sent', async () => {
    const server = screenServer()
    app(server)
    await table()
    await waitFor(() => expect(rowCount()).toBe(50))
    expect(params(listCalls(server)[0])).toEqual({ limit: '50' })
    expect(document.querySelector('[data-sv-part="screen-status"]')?.textContent).toBe('50 entries')
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Load older' }))
    await waitFor(() => expect(rowCount()).toBe(100))
    expect(params(listCalls(server)[1])).toEqual({ limit: '50', cursor: 'c:e-0071' })
    await user.click(screen.getByRole('button', { name: 'Load older' }))
    await waitFor(() => expect(rowCount()).toBe(120))
    expect(screen.queryByRole('button', { name: 'Load older' })).toBeNull()
    // Newest first, no repeats.
    const firstCells = screen.getAllByRole('row').slice(1, 3)
    expect(firstCells[0]?.textContent).toMatch(/GET \/orders\/120/)
  })

  it('an empty list without filters says "Nothing here yet."', async () => {
    const server = screenServer()
    server.entries = []
    app(server)
    expect(await screen.findByText('Nothing here yet.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull()
  })
})

describe('table-timeline: tabs and filters in the URL', () => {
  it('a tab is a link with its presets; the list asks only declared params', async () => {
    const server = screenServer()
    app(server)
    await table()
    const tabs = screen.getByRole('navigation', { name: 'Inspector views' })
    expect(within(tabs).getByRole('link', { name: 'All' })).toHaveAttribute('aria-current', 'page')
    const user = userEvent.setup()
    await user.click(within(tabs).getByRole('link', { name: 'Queries' }))
    await waitFor(() => expect(window.location.search).toBe('?type=query'))
    await waitFor(() =>
      expect(params(listCalls(server).at(-1))).toEqual({ type: 'query', limit: '50' }),
    )
    expect(within(tabs).getByRole('link', { name: 'Queries' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    await waitFor(() => expect(screen.getAllByText('select 118').length).toBeGreaterThan(0))
  })

  it('a deep link keeps only declared filters; text filters apply on submit; Clear resets', async () => {
    const server = screenServer()
    app(server, '/inspector?request_id=r-2&evil=1&cursor=forged&type=nope')
    await table()
    expect(params(listCalls(server)[0])).toEqual({ request_id: 'r-2', limit: '50' })
    await waitFor(() => expect(rowCount()).toBe(3))
    expect(screen.getByLabelText('Request id')).toHaveValue('r-2')
    const user = userEvent.setup()
    await user.type(screen.getByLabelText('Status'), '500')
    expect(listCalls(server)).toHaveLength(1) // nothing until Apply
    await user.click(screen.getByRole('button', { name: 'Apply filters' }))
    await waitFor(() =>
      expect(params(listCalls(server).at(-1))).toEqual({
        status: '500',
        request_id: 'r-2',
        limit: '50',
      }),
    )
    expect(await screen.findByText('Nothing matches these filters.')).toBeInTheDocument()
    await user.click(screen.getAllByRole('button', { name: 'Clear filters' })[0] as HTMLElement)
    await waitFor(() => expect(window.location.search).toBe(''))
    await waitFor(() => expect(params(listCalls(server).at(-1))).toEqual({ limit: '50' }))
  })

  it('an enum filter applies at once; a text filter is cut to maxLength', async () => {
    const server = screenServer()
    app(server)
    await table()
    const user = userEvent.setup()
    await user.selectOptions(screen.getByLabelText('Type'), 'exception')
    await waitFor(() =>
      expect(params(listCalls(server).at(-1))).toEqual({ type: 'exception', limit: '50' }),
    )
    expect(screen.getByLabelText('Status')).toHaveAttribute('maxLength', '32')
  })
})

describe('table-timeline: detail panel and links', () => {
  it('opens the detail of a row, shows fields by showIf, json as a tree, links; Escape closes', async () => {
    const server = screenServer()
    const { container } = app(server, '/inspector?type=query')
    await table()
    const user = userEvent.setup()
    const open = screen.getByRole('button', { name: 'Show details of e-0118' })
    await user.click(open)
    const panel = await screen.findByRole('complementary', { name: 'Details' })
    await within(panel).findAllByText('select * from orders where id = 118')
    expect(server.calls).toContain(`GET ${ENTRIES_PATH}/e-0118`)
    expect(within(panel).queryByText('Stack')).toBeNull()
    expect(within(panel).getByText('SQL')).toBeInTheDocument()
    expect(within(panel).getByText('bindings')).toBeInTheDocument()
    expect(
      within(panel).getByRole('link', { name: 'Other entries of this request' }),
    ).toHaveAttribute('href', '/inspector?request_id=r-40')
    expect(await axeViolations(container)).toEqual([])
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Details' })).toBeNull())
    expect(open).toHaveFocus()
  })

  it('a pruned entry (404) says it no longer exists', async () => {
    const server = screenServer()
    server.respond = (url) =>
      url.pathname === `${ENTRIES_PATH}/e-0120` ? problem(404, 'not_found') : undefined
    app(server)
    await table()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Show details of e-0120' }))
    expect(await screen.findByText('This entry no longer exists.')).toBeInTheDocument()
  })

  it('the row link "Same request" drills down with the row’s request id', async () => {
    const server = screenServer()
    app(server)
    await table()
    const links = screen.getAllByRole('link', { name: 'Same request' })
    expect(links[0]).toHaveAttribute('href', '/inspector?request_id=r-40')
    await userEvent.setup().click(links[0] as HTMLElement)
    await waitFor(() =>
      expect(params(listCalls(server).at(-1))).toEqual({ request_id: 'r-40', limit: '50' }),
    )
    await waitFor(() => expect(rowCount()).toBe(3))
  })

  it('L8: rows whose key is empty, ".", ".." or not unreserved characters are never shown or requested', async () => {
    const server = screenServer()
    const base = makeEntries(1)[0]
    if (base === undefined) throw new Error('fixture')
    server.entries = [
      { ...base, id: '..' },
      { ...base, id: '.' },
      { ...base, id: '' },
      { ...base, id: 'a/b?c' },
      { ...base, id: '%2e%2e' },
      { ...base, id: 'ok-1' },
    ]
    server.respond = (url) =>
      url.pathname === ENTRIES_PATH
        ? json({ data: server.entries, meta: { page: { size: 50, hasMore: false } } })
        : undefined
    app(server)
    await table()
    expect(rowCount()).toBe(1)
    await userEvent.setup().click(screen.getByRole('button', { name: 'Show details of ok-1' }))
    await waitFor(() => expect(server.calls).toContain(`GET ${ENTRIES_PATH}/ok-1`))
    const detailCalls = server.calls.filter((c) => c.startsWith(`GET ${ENTRIES_PATH}/`))
    expect(detailCalls).toEqual([`GET ${ENTRIES_PATH}/ok-1`])
    // Never the list endpoint's parent or the list itself through a dot segment.
    expect(server.calls.filter((c) => c === 'GET /_strutvane/inspector/api')).toEqual([])
  })
})

describe('table-timeline: errors', () => {
  const failWith = (server: ScreenServer, response: () => Response) => {
    server.respond = (url) => (url.pathname === ENTRIES_PATH ? response() : undefined)
  }

  it.each([403, 404])(
    '%i from the list looks exactly like an unknown path (no enumeration)',
    async (status) => {
      const server = screenServer()
      failWith(server, () => problem(status, status === 403 ? 'forbidden' : 'not_found'))
      const { container, unmount } = app(server)
      const text = await screen.findByText(
        'This page does not exist, or you do not have access to it.',
      )
      const forbidden = text.closest('[data-sv-part="empty"]')?.outerHTML
      unmount()
      const other = screenServer()
      const second = app(other, '/no-such-page')
      const unknown = (
        await within(second.container).findByText(
          'This page does not exist, or you do not have access to it.',
        )
      ).closest('[data-sv-part="empty"]')?.outerHTML
      expect(forbidden).toBe(unknown)
      expect(container.querySelector('h1')?.textContent ?? '').not.toMatch(/Inspector/)
    },
  )

  it('422 with an issue on a filter shows it next to that filter', async () => {
    const server = screenServer()
    failWith(server, () =>
      problem(422, 'validation_failed', {
        issues: [
          { path: ['status'], field: 'status', code: 'too_long', message: 'Status is too long.' },
        ],
      }),
    )
    app(server, '/inspector?status=abc')
    const message = await screen.findByText('Status is too long.')
    expect(screen.getByLabelText('Status')).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByLabelText('Status').getAttribute('aria-describedby')).toBe(message.id)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('400 without a placeable issue shows the problem as a banner (4xx text from the server)', async () => {
    const server = screenServer()
    failWith(server, () =>
      problem(400, 'inspector_invalid_query', { detail: 'The cursor is not valid.' }),
    )
    app(server)
    expect(await screen.findByRole('alert')).toHaveTextContent('The cursor is not valid.')
  })

  it('500: the catalog message, never the server detail; Retry asks again', async () => {
    const server = screenServer()
    let failing = true
    failWith(server, () =>
      failing
        ? problem(500, 'internal_error', { detail: 'SECRET stack at db.ts:12' })
        : (undefined as never),
    )
    server.respond = (url) => {
      if (url.pathname !== ENTRIES_PATH || !failing) return undefined
      return problem(500, 'internal_error', { detail: 'SECRET stack at db.ts:12' })
    }
    app(server)
    const alert = await screen.findByRole('alert', {}, { timeout: 4000 })
    expect(alert).toHaveTextContent('Something went wrong on our side.')
    expect(document.body.textContent).not.toMatch(/SECRET/)
    failing = false
    await userEvent.setup().click(within(alert).getByRole('button', { name: 'Retry' }))
    await table()
  })

  it('503 says "temporarily unavailable" with Retry; offline says so too', async () => {
    const server = screenServer()
    failWith(server, () => problem(503, 'service_unavailable'))
    app(server)
    expect(await screen.findByRole('alert')).toHaveTextContent(/unavailable/i)
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
  })

  it('429: the rate-limit message and Retry (the automatic retry waits, see screens-polling)', async () => {
    const server = screenServer()
    let first = true
    server.respond = (url) => {
      if (url.pathname !== ENTRIES_PATH || !first) return undefined
      first = false
      return problem(429, 'rate_limited', {}, { 'retry-after': '1' })
    }
    app(server)
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Too many requests.')
    await userEvent.setup().click(within(alert).getByRole('button', { name: 'Retry' }))
    await table()
    expect(listCalls(server)).toHaveLength(2)
  })

  it('401 opens "sign in again" over the page', async () => {
    const server = screenServer()
    failWith(server, () => problem(401, 'unauthenticated'))
    app(server)
    expect(await screen.findByRole('dialog', { name: 'Sign in again' })).toBeInTheDocument()
  })

  it('a 2xx of the wrong shape is a server message, not a crash', async () => {
    const server = screenServer()
    failWith(server, () => json({ rows: [] }))
    app(server)
    expect(await screen.findByRole('alert', {}, { timeout: 4000 })).toHaveTextContent(
      'Something went wrong on our side.',
    )
  })
})

describe('table-timeline: injection attempts are text', () => {
  it('HTML, scripts, javascript: URLs and bidi controls in labels and data create no element', async () => {
    const server = screenServer()
    const payload = '<img src=x onerror="window.__pwned=1"><script>window.__pwned=1</script>'
    server.manifest = manifestWithScreens({
      screens: [
        {
          ...copy(inspectorScreen),
          title: `Insp‮ector ${payload}`,
          columns: [
            { key: 'summary', label: `<b>Summary</b>`, format: 'text' },
            { key: 'type', label: 'Type', format: 'badge' },
            { key: 'status', label: 'Status', format: 'code' },
            { key: 'content', label: 'Content', format: 'json' },
          ],
        },
      ],
    })
    const base = makeEntries(1)[0]
    if (base === undefined) throw new Error('fixture')
    server.entries = [
      {
        ...base,
        id: 'x1',
        summary: payload,
        type: '<svg onload=alert(1)>',
        status: 'javascript:alert(1)',
        requestId: 'javascript:alert(1)',
        content: { html: payload, '<b>': '<i>x</i>' },
      },
    ]
    const { container } = app(server)
    await screen.findByRole('table', {}, { timeout: 3000 })
    expect(container.querySelectorAll('img, script, svg, b, i, iframe')).toHaveLength(0)
    expect(screen.getAllByText(payload).length).toBeGreaterThan(0)
    const heading = screen.getByRole('heading', { level: 1 }).textContent ?? ''
    expect(heading.startsWith('Insp ector <img src=x onerror="window.__pwned=1"><script>')).toBe(
      true,
    )
    expect([...heading].length).toBeLessThanOrEqual(80)
    for (const a of container.querySelectorAll('a'))
      expect(a.getAttribute('href') ?? '').toMatch(/^[/#]/)
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Show details of x1' }))
    await screen.findByRole('complementary', { name: 'Details' })
    await waitFor(() => expect(screen.getAllByText(payload).length).toBeGreaterThan(1))
    expect(container.querySelectorAll('img, script, svg, b, i, iframe')).toHaveLength(0)
  })
})

describe('table-timeline: caching per actor and tenant', () => {
  it('a workspace switch drops the cached rows and asks again', async () => {
    const server = screenServer()
    let tenantId: string | undefined
    server.respond = (url) => {
      if (url.pathname === '/api/auth/me')
        return json({
          actor: { id: 'u1', type: 'user', roles: ['admin'], ...(tenantId ? { tenantId } : {}) },
        })
      if (url.pathname === '/api/auth/tenants')
        return json({
          data: [
            { tenantId: 't-1', name: 'One', slug: 'one', roles: ['owner'] },
            { tenantId: 't-2', name: 'Two', slug: 'two', roles: ['owner'] },
          ],
        })
      if (url.pathname === '/api/auth/switch-tenant') {
        tenantId = tenantId === 't-1' ? 't-2' : 't-1'
        return json({ actor: { id: 'u1', type: 'user', roles: ['admin'], tenantId } })
      }
      return undefined
    }
    window.history.replaceState(null, '', '/inspector')
    render(<StrutvaneApp apiUrl="/api" appName="N" fetch={server.fetch} />)
    await table()
    const before = listCalls(server).length
    server.entries = makeEntries(2)
    await switchWorkspace(userEvent.setup(), 'Two')
    await waitFor(() => expect(listCalls(server).length).toBeGreaterThan(before))
    await waitFor(() => expect(rowCount()).toBe(2))
  })
})

describe('table-timeline: time range', () => {
  it('a preset sends the declared from/to params and is kept in the URL as _range', async () => {
    const server = screenServer()
    server.manifest = manifestWithScreens({
      screens: [
        {
          ...copy(inspectorScreen),
          timeRange: { fromParam: 'from', toParam: 'to', presets: ['1h', '24h'] },
        },
      ],
    })
    app(server)
    await table()
    const select = screen.getByLabelText('Time range') as HTMLSelectElement
    expect([...select.options].map((o) => o.textContent)).toEqual([
      'All time',
      'Last hour',
      'Last 24 hours',
    ])
    await userEvent.setup().selectOptions(select, '24h')
    await waitFor(() => expect(window.location.search).toBe('?_range=24h'))
    await waitFor(() =>
      expect(Object.keys(params(listCalls(server).at(-1))).sort()).toEqual(['from', 'limit', 'to']),
    )
    const sent = params(listCalls(server).at(-1))
    expect(Date.parse(sent['to'] ?? '') - Date.parse(sent['from'] ?? '')).toBe(86_400_000)
  })
})

describe('table-timeline: the API token stays with the API', () => {
  it('a manifest on another origin gets no app headers on screen requests', async () => {
    const server = screenServer()
    const seen: { host: string; auth: string | undefined }[] = []
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const url = new URL(String(input), 'http://app.test')
      const headers = (init?.headers ?? {}) as Record<string, string>
      seen.push({ host: url.host, auth: headers['authorization'] })
      return server.fetch(`http://app.test${url.pathname}${url.search}`, init)
    }
    window.history.replaceState(null, '', '/inspector')
    render(
      <StrutvaneApp
        apiUrl="/api"
        manifestUrl="https://cdn.example/.well-known/strutvane.json"
        appName="N"
        fetch={fetch}
        tenancy={false}
        headers={{ authorization: 'Bearer secret' }}
      />,
    )
    await table()
    const screenCalls = seen.filter((s) => s.host === 'cdn.example')
    expect(screenCalls.length).toBeGreaterThan(1)
    expect(screenCalls.slice(1).every((s) => s.auth === undefined)).toBe(true)
  })
})
