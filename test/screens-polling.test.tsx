// @vitest-environment jsdom
// RFC-0016 §3.5, §6.1 "Request floods": a timeline with `refresh` polls its FIRST page only,
// never faster than 10 s, only while the document is visible, merges new rows on top (older pages
// stay), and stops after a 429 until Retry-After has passed.
import { render, screen, waitFor } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StrutvaneApp } from '../src/react/StrutvaneApp.tsx'
import {
  ENTRIES_PATH,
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
