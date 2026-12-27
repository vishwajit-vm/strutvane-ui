// @vitest-environment jsdom
// RFC-0016 §3.5, §6.1 "Request floods": a timeline with `refresh` polls its FIRST page only,
// never faster than 10 s, only while the document is visible, merges new rows on top (older pages
// stay), and stops after a 429 until Retry-After has passed.
import { render, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StrutvaneApp } from '../src/react/StrutvaneApp.tsx'
import { MAX_TIMELINE_ROWS } from '../src/react/TableTimeline.tsx'
import {
  ENTRIES_PATH,
  json,
  makeEntries,
  problem,
  type ScreenServer,
  screenServer,
} from './fixtures/screen-server.ts'
import { copy, inspectorScreen, manifestWithScreens } from './fixtures/screens.ts'
import './helpers.tsx'

const setVisibility = (state: 'visible' | 'hidden') => {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true })
  document.dispatchEvent(new Event('visibilitychange'))
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  window.history.replaceState(null, '', '/inspector')
})
afterEach(() => {
  setVisibility('visible')
  vi.useRealTimers()
  window.history.replaceState(null, '', '/')
})

const listCalls = (server: ScreenServer) =>
  server.calls.filter((c) => c.startsWith(`GET ${ENTRIES_PATH}?`))

const start = async (server: ScreenServer) => {
  render(<StrutvaneApp apiUrl="/api" appName="N" fetch={server.fetch} tenancy={false} />)
  await screen.findByRole('table', { name: 'Inspector' }, { timeout: 4000 })
}

const status = () => document.querySelector('[data-sv-part="screen-status"]')?.textContent

describe('timeline polling', () => {
  it('polls the first page every 10 s and merges new rows on top; older pages stay', async () => {
    const server = screenServer()
    await start(server)
    expect(
      screen.getByText('Updates every 10 seconds while this page is open.'),
    ).toBeInTheDocument()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await user.click(screen.getByRole('button', { name: 'Load older' }))
    await waitFor(() => expect(screen.getAllByRole('row')).toHaveLength(101))
    const before = listCalls(server).length
    const newer = makeEntries(122).slice(0, 2)
    server.entries = [...newer, ...server.entries]
    await vi.advanceTimersByTimeAsync(9_000)
    expect(listCalls(server)).toHaveLength(before)
    await vi.advanceTimersByTimeAsync(1_500)
    await waitFor(() => expect(listCalls(server)).toHaveLength(before + 1))
    expect(listCalls(server).at(-1)).toBe(`GET ${ENTRIES_PATH}?limit=50`)
    await waitFor(() => expect(screen.getAllByRole('row')).toHaveLength(103))
    expect(screen.getAllByRole('row')[1]?.textContent).toMatch(/GET \/orders\/122/)
    expect(status()).toBe('102 entries 2 new entries')
  })

  it('never faster than 10 s, whatever the entry says (a forged 1 s is dropped by the parser)', async () => {
    const server = screenServer()
    server.manifest = manifestWithScreens({
      screens: [{ ...copy(inspectorScreen), refresh: { seconds: 1 } }],
    })
    render(<StrutvaneApp apiUrl="/api" appName="N" fetch={server.fetch} tenancy={false} />)
    expect(
      await screen.findByText('This page does not exist, or you do not have access to it.'),
    ).toBeInTheDocument()
    expect(listCalls(server)).toEqual([])
  })

  it('pauses while the document is hidden', async () => {
    const server = screenServer()
    await start(server)
    setVisibility('hidden')
    const before = listCalls(server).length
    await vi.advanceTimersByTimeAsync(45_000)
    expect(listCalls(server)).toHaveLength(before)
    setVisibility('visible')
    await vi.advanceTimersByTimeAsync(10_500)
    await waitFor(() => expect(listCalls(server).length).toBeGreaterThan(before))
  })

  it('a 429 stops polling until Retry-After has passed', async () => {
    const server = screenServer()
    await start(server)
    let limited = true
    server.respond = (url) =>
      url.pathname === ENTRIES_PATH && limited
        ? problem(429, 'rate_limited', {}, { 'retry-after': '60' })
        : undefined
    const before = listCalls(server).length
    await vi.advanceTimersByTimeAsync(10_500)
    await waitFor(() => expect(listCalls(server)).toHaveLength(before + 1))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Too many requests.'))
    await vi.advanceTimersByTimeAsync(40_000)
    expect(listCalls(server)).toHaveLength(before + 1)
    limited = false
    await vi.advanceTimersByTimeAsync(21_000)
    await waitFor(() => expect(listCalls(server)).toHaveLength(before + 2))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })
})

describe('grid polling', () => {
  it('re-fetches every widget every refresh.seconds (≥ 30) while visible, never the layout', async () => {
    window.history.replaceState(null, '', '/dashboards/sales')
    const server = screenServer()
    render(<StrutvaneApp apiUrl="/api" appName="N" fetch={server.fetch} tenancy={false} />)
    await screen.findByText('1,234.50', {}, { timeout: 4000 })
    const widgets = () => server.calls.filter((c) => c.includes('/widgets/revenue'))
    const layouts = () => server.calls.filter((c) => c === 'GET /api/_dashboards/sales')
    const before = widgets().length
    await vi.advanceTimersByTimeAsync(59_000)
    expect(widgets()).toHaveLength(before)
    await vi.advanceTimersByTimeAsync(1_500)
    await waitFor(() => expect(widgets()).toHaveLength(before + 1))
    expect(layouts()).toHaveLength(1)
    setVisibility('hidden')
    await vi.advanceTimersByTimeAsync(180_000)
    expect(widgets()).toHaveLength(before + 1)
  })
})

describe('back-off after 429 / 503', () => {
  it('Retry-After: 0 or a past date never loops: at least the 10 s floor, doubling, then it stops', async () => {
    const server = screenServer()
    let mode: 'zero' | 'past' = 'zero'
    server.respond = (url) =>
      url.pathname === ENTRIES_PATH
        ? problem(
            429,
            'rate_limited',
            {},
            {
              'retry-after': mode === 'zero' ? '0' : 'Sun, 01 Jan 2023 00:00:00 GMT',
            },
          )
        : undefined
    render(<StrutvaneApp apiUrl="/api" appName="N" fetch={server.fetch} tenancy={false} />)
    await screen.findByRole('alert', {}, { timeout: 4000 })
    expect(listCalls(server)).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(9_000)
    expect(listCalls(server)).toHaveLength(1)
    mode = 'past'
    await vi.advanceTimersByTimeAsync(1_500) // 10 s: retry 1
    await waitFor(() => expect(listCalls(server)).toHaveLength(2))
    await vi.advanceTimersByTimeAsync(19_000) // the next waits 20 s
    expect(listCalls(server)).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(1_500)
    await waitFor(() => expect(listCalls(server)).toHaveLength(3))
    // 40 s, 80 s, 160 s, then no more automatic retries (Retry stays on screen).
    for (const wait of [40_000, 80_000, 160_000]) {
      const before = listCalls(server).length
      await vi.advanceTimersByTimeAsync(wait + 500)
      await waitFor(() => expect(listCalls(server)).toHaveLength(before + 1))
    }
    const settled = listCalls(server).length
    await vi.advanceTimersByTimeAsync(600_000)
    expect(listCalls(server)).toHaveLength(settled)
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
  })

  it('no automatic retry while the page is hidden; it asks when the page shows again', async () => {
    const server = screenServer()
    let limited = true
    server.respond = (url) =>
      url.pathname === ENTRIES_PATH && limited
        ? problem(503, 'service_unavailable', {}, { 'retry-after': '10' })
        : undefined
    render(<StrutvaneApp apiUrl="/api" appName="N" fetch={server.fetch} tenancy={false} />)
    await screen.findByRole('alert', {}, { timeout: 4000 })
    setVisibility('hidden')
    limited = false
    await vi.advanceTimersByTimeAsync(60_000)
    expect(listCalls(server)).toHaveLength(1)
    setVisibility('visible')
    await waitFor(() => expect(listCalls(server)).toHaveLength(2))
    await screen.findByRole('table', { name: 'Inspector' })
  })
})

describe('row cap and skipped entries', () => {
  it('a poll that shares no row with the screen is not merged: "Show the latest" restarts', async () => {
    const server = screenServer()
    await start(server)
    // 60 new entries in 10 s: more than one page; the poll overlaps nothing on screen.
    const flood = makeEntries(180).slice(0, 60)
    server.entries = [...flood, ...server.entries]
    await vi.advanceTimersByTimeAsync(10_500)
    const note = await screen.findByText('More new entries arrived than this page shows at once.')
    expect(screen.getAllByRole('row')).toHaveLength(51) // unchanged
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await user.click(
      within(note.closest('[data-sv-part="screen-skipped"]') as HTMLElement).getByRole('button', {
        name: 'Show the latest',
      }),
    )
    await waitFor(() =>
      expect(screen.getAllByRole('row')[1]?.textContent).toMatch(/GET \/orders\/180/),
    )
    expect(screen.queryByText('More new entries arrived than this page shows at once.')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Load older' }))
    await waitFor(() =>
      expect(listCalls(server).at(-1)).toBe(`GET ${ENTRIES_PATH}?limit=50&cursor=c%3Ae-0131`),
    )
  })

  it('a list page never holds more rows than it asked for', async () => {
    const server = screenServer()
    server.respond = (url) =>
      url.pathname === ENTRIES_PATH
        ? json({ data: server.entries, meta: { page: { size: 120, hasMore: false } } })
        : undefined
    await start(server)
    expect(screen.getAllByRole('row')).toHaveLength(51)
  })

  it(`never keeps more than ${MAX_TIMELINE_ROWS} rows: then "Load older" stops and says why`, async () => {
    const server = screenServer()
    server.entries = makeEntries(1100)
    server.manifest = manifestWithScreens({
      screens: [
        {
          ...copy(inspectorScreen),
          list: {
            ...(copy(inspectorScreen)['list'] as object),
            pageSize: { default: 100, max: 100 },
          },
        },
      ],
    })
    await start(server)
    // Counting <tr> elements directly: `getAllByRole('row')` computes accessibility roles for
    // every node and takes seconds per call at 1,000 rows in jsdom, which timed this test out
    // on a loaded machine. The list renders plain table rows, so the count is the same.
    const tableRows = () => document.querySelectorAll('tr').length
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    for (let loaded = 100; loaded < MAX_TIMELINE_ROWS; loaded += 100) {
      await user.click(screen.getByRole('button', { name: 'Load older' }))
      await waitFor(() => expect(tableRows()).toBe(loaded + 101), {
        timeout: 5000,
      })
    }
    expect(screen.getByRole('button', { name: 'Load older' })).toBeEnabled()
    await user.click(screen.getByRole('button', { name: 'Load older' }))
    await waitFor(
      () =>
        expect(
          screen.getByText('Showing the latest 1,000 entries. Use the filters to find older ones.'),
        ).toBeInTheDocument(),
      { timeout: 5000 },
    )
    expect(tableRows()).toBe(MAX_TIMELINE_ROWS + 1)
    expect(screen.queryByRole('button', { name: 'Load older' })).toBeNull()
    // 180 s: ten loads that render up to 1,000 rows in jsdom take ~25 s alone and over 60 s
    // while the rest of the suite runs in parallel workers on a loaded machine.
  }, 180_000)
})
