// @vitest-environment jsdom
// RFC-0037: the `resource-calendar` screen inside <StrutvaneApp>: the month and week grids in a
// pinned time zone (named in the header), range queries on the resource's own list route with one
// `maxEvents` budget, keyboard and "Reschedule…" moves that keep the duration, the only write (a
// PATCH with `start` / `end` only), rollback on refusal, and the fail-closed entry check.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  dayDistance,
  inputValueOf,
  rescheduleFromInput,
  resolveTimeZone,
} from '../src/react/ResourceCalendar.tsx'
import { StrutvaneApp } from '../src/react/StrutvaneApp.tsx'
import { holdTimers } from './fixtures/held-timers.ts'
import { field, resource } from './fixtures/manifest.ts'
import {
  calendarEntry,
  json,
  problem,
  type ViewServer,
  viewManifest,
  viewServer,
  visitResource,
} from './fixtures/resource-view-server.ts'
import { axeViolations } from './helpers.tsx'

beforeEach(() => {
  // Only the clock is fake (today = Sunday 15 March 2026): timers stay real for the UI.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-03-15T10:00:00Z'))
  window.history.replaceState(null, '', '/')
  document.cookie = 'XSRF-TOKEN=csrf-123'
})
afterEach(() => {
  vi.useRealTimers()
  window.history.replaceState(null, '', '/')
  document.cookie = 'XSRF-TOKEN=; max-age=0'
})

const visits = () => [
  {
    id: 'v1',
    title: 'Site visit',
    starts_at: '2026-03-10T08:00:00.000Z',
    ends_at: '2026-03-10T09:00:00.000Z',
  },
  {
    id: 'v2',
    title: 'Trade fair',
    starts_at: '2026-03-17T08:00:00.000Z',
    ends_at: '2026-03-19T16:00:00.000Z',
  },
  { id: 'v3', title: 'Call back', starts_at: '2026-03-20T12:00:00.000Z', ends_at: null },
]

const app = (server: ViewServer, path = '/views/visits', timeZone = 'Europe/Berlin') => {
  window.history.replaceState(null, '', path)
  return render(
    <StrutvaneApp
      apiUrl="/api"
      appName="Northwind"
      fetch={server.fetch}
      tenancy={false}
      timeZone={timeZone}
    />,
  )
}

const event = (title: string) => screen.getByRole('listitem', { name: title })
const live = () => document.querySelector('[data-sv-screen-type] p[role="status"]') as HTMLElement
const notice = () => document.querySelector('[data-sv-part="move-notice"]')?.textContent ?? ''
const day = (date: string) => document.querySelector(`[data-sv-date="${date}"]`) as HTMLElement
const visitCalls = (server: ViewServer) =>
  server.calls.filter((c) => c.startsWith('GET /api/visits'))

const ready = async () => {
  await screen.findByRole('heading', { level: 1, name: 'Visits' }, { timeout: 3000 })
  await waitFor(() => expect(event('Site visit')).toBeInTheDocument(), { timeout: 3000 })
}

describe('resource-calendar: reading', () => {
  it('draws the month in the pinned zone, Monday first, from two range queries; axe', async () => {
    const server = viewServer()
    server.visits = visits()
    const { container } = app(server)
    await ready()
    expect(screen.getByText('Times in Europe/Berlin')).toBeInTheDocument()
    expect(screen.getByText('March 2026')).toBeInTheDocument()
    const headers = within(screen.getByRole('table')).getAllByRole('columnheader')
    expect(headers.map((h) => h.textContent)).toEqual([
      'Mon',
      'Tue',
      'Wed',
      'Thu',
      'Fri',
      'Sat',
      'Sun',
    ])
    expect(day('2026-03-15')).toHaveAttribute('aria-current', 'date')
    // Two queries (events may have no end), each sorted by start, to the descriptor's path.
    const calls = visitCalls(server)
    expect(calls).toHaveLength(2)
    expect(calls.some((c) => c.includes('filter%5Bends_at%5D%5Bnull%5D=true'))).toBe(true)
    expect(
      calls.every((c) => new URLSearchParams(c.split('?')[1]).get('sort')?.startsWith('starts_at')),
    ).toBe(true)
    // A three-day event is interactive once; its other days are hidden continuations.
    expect(
      within(day('2026-03-17')).getByRole('listitem', { name: 'Trade fair' }),
    ).toBeInTheDocument()
    expect(day('2026-03-18').querySelector('[data-sv-continued="true"]')).toHaveAttribute(
      'aria-hidden',
      'true',
    )
    expect(screen.getAllByRole('listitem', { name: 'Trade fair' })).toHaveLength(1)
    expect(await axeViolations(container)).toEqual([])
  })

  it('Previous / Next / Today move the range and reload; Week shows one week', async () => {
    const server = viewServer()
    server.visits = visits()
    app(server)
    await ready()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Next month' }))
    await screen.findByText('April 2026')
    await waitFor(() => expect(visitCalls(server).length).toBe(4))
    await user.click(screen.getByRole('button', { name: 'Today' }))
    await screen.findByText('March 2026')
    await user.click(screen.getByRole('button', { name: 'Week' }))
    expect(screen.getByRole('button', { name: 'Week' })).toHaveAttribute('aria-pressed', 'true')
    await waitFor(() => expect(screen.getAllByRole('row')).toHaveLength(2))
    expect(day('2026-03-09')).toBeInTheDocument()
    expect(day('2026-03-16')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Previous week' }))
    await waitFor(() => expect(day('2026-03-02')).toBeInTheDocument())
  })

  it('pages each query until a short page, under one maxEvents budget; says when it is cut short', async () => {
    const server = viewServer()
    server.visits = Array.from({ length: 5 }, (_, i) => ({
      id: `v${i}`,
      title: `Visit ${i}`,
      starts_at: `2026-03-1${i}T08:00:00.000Z`,
      ends_at: `2026-03-1${i}T09:00:00.000Z`,
    }))
    server.manifest = viewManifest({ screens: [{ ...calendarEntry, pageSize: 2, maxEvents: 3 }] })
    app(server)
    await screen.findByText(
      'There are more events than shown. Narrow the range.',
      {},
      { timeout: 3000 },
    )
    expect(
      document.querySelectorAll('[data-sv-part="calendar-event"]:not([data-sv-continued])'),
    ).toHaveLength(3)
    expect(visitCalls(server).some((c) => c.includes('page%5Bnumber%5D=2'))).toBe(true)
  })

  it('a 403 on the range shows the not-found page; a 500 offers Retry', async () => {
    const server = viewServer()
    let fail = true
    server.respond = (url) =>
      url.pathname === '/api/visits' && fail ? problem(500, 'internal_error') : undefined
    server.visits = visits()
    app(server)
    const retry = await screen.findByRole('button', { name: 'Retry' }, { timeout: 3000 })
    fail = false
    await userEvent.setup().click(retry)
    await ready()

    const denied = viewServer()
    denied.respond = (url) =>
      url.pathname === '/api/visits' ? problem(403, 'forbidden') : undefined
    app(denied)
    await screen.findAllByText(
      'This page does not exist, or you do not have access to it.',
      {},
      { timeout: 3000 },
    )
  })

  it('fails closed: an end column this actor cannot read shows "not available" and requests nothing', async () => {
    const server = viewServer()
    server.manifest = viewManifest({
      resources: [
        resource({
          ...visitResource,
          fields: visitResource.fields.filter((f) => f.name !== 'ends_at'),
        }),
      ],
    })
    app(server)
    await screen.findByText('This view is not available to you.', {}, { timeout: 3000 })
    expect(visitCalls(server)).toEqual([])
  })
})

describe('resource-calendar: moving', () => {
  it('keyboard: lift, a day later, drop; the PATCH keeps the duration and writes start/end only', async () => {
    const server = viewServer()
    server.visits = visits()
    app(server)
    await ready()
    const user = userEvent.setup()
    event('Site visit').focus()
    await user.keyboard(' ')
    await waitFor(() => expect(live().textContent).toMatch(/^Picked up Site visit, on /))
    await user.keyboard('{ArrowRight}')
    await waitFor(() => expect(live().textContent).toMatch(/^Site visit: Mar 11, 2026/))
    await user.keyboard(' ')
    await waitFor(() => expect(server.writes).toHaveLength(1))
    const [write] = server.writes
    expect(write?.path).toBe('/api/visits/v1')
    expect(write?.body).toEqual({
      starts_at: '2026-03-11T08:00:00.000Z',
      ends_at: '2026-03-11T09:00:00.000Z',
    })
    expect(write?.headers['x-xsrf-token']).toBe('csrf-123')
    expect(write?.headers['idempotency-key']).toMatch(/.{8,}/)
    await waitFor(() =>
      expect(
        within(day('2026-03-11')).getByRole('listitem', { name: 'Site visit' }),
      ).toBeInTheDocument(),
    )
    await waitFor(() => expect(document.activeElement).toBe(event('Site visit')))
  })

  it('week view: ArrowDown moves by one slot; Escape cancels and keeps focus', async () => {
    const server = viewServer()
    server.visits = visits()
    app(server)
    await ready()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Week' }))
    await waitFor(() => expect(event('Site visit')).toBeInTheDocument())
    event('Site visit').focus()
    await user.keyboard(' {ArrowDown}{Escape}')
    await waitFor(() =>
      expect(live().textContent).toMatch(/^Reschedule cancelled\. Site visit stays on /),
    )
    expect(document.activeElement).toBe(event('Site visit'))
    await user.keyboard(' {ArrowDown} ')
    await waitFor(() => expect(server.writes).toHaveLength(1))
    expect(server.writes[0]?.body).toEqual({
      starts_at: '2026-03-10T08:30:00.000Z',
      ends_at: '2026-03-10T09:30:00.000Z',
    })
  })

  it('Reschedule… takes a local date and time in the pinned zone; an invalid value sends nothing', async () => {
    const server = viewServer()
    server.visits = visits()
    app(server)
    await ready()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Reschedule… Site visit' }))
    const input = screen.getByLabelText(/New start/) as HTMLInputElement
    expect(document.activeElement).toBe(input)
    expect(input.value).toBe('2026-03-10T09:00')
    fireEvent.change(input, { target: { value: '' } })
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Enter a valid date and time.')).toBeInTheDocument()
    expect(server.writes).toEqual([])
    fireEvent.change(input, { target: { value: '2026-03-12T14:30' } })
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(server.writes).toHaveLength(1))
    // Berlin is UTC+1 on 12 March: 14:30 local is 13:30Z; the hour-long visit keeps its length.
    expect(server.writes[0]?.body).toEqual({
      starts_at: '2026-03-12T13:30:00.000Z',
      ends_at: '2026-03-12T14:30:00.000Z',
    })
  })

  it('Escape closes Reschedule… and returns focus to its button', async () => {
    const server = viewServer()
    server.visits = visits()
    app(server)
    await ready()
    const user = userEvent.setup()
    const toggle = screen.getByRole('button', { name: 'Reschedule… Site visit' })
    await user.click(toggle)
    await user.keyboard('{Escape}')
    await waitFor(() => expect(toggle).toHaveAttribute('aria-expanded', 'false'))
    expect(document.activeElement).toBe(toggle)
  })

  it('a refused move rolls back with the reason', async () => {
    const server = viewServer()
    server.visits = visits()
    server.respond = (_url, method) =>
      method === 'PATCH'
        ? problem(422, 'validation_failed', { detail: 'Visits need a free room.' })
        : undefined
    app(server)
    await ready()
    event('Site visit').focus()
    await userEvent.setup().keyboard(' {ArrowRight} ')
    await waitFor(() =>
      expect(notice()).toContain('Site visit could not be moved: Visits need a free room.'),
    )
    await waitFor(() =>
      expect(
        within(day('2026-03-10')).getByRole('listitem', { name: 'Site visit' }),
      ).toBeInTheDocument(),
    )
  })

  it('a gone event is removed and the user told', async () => {
    const gone = viewServer()
    gone.visits = visits()
    gone.respond = (_url, method) => {
      if (method !== 'PATCH') return undefined
      gone.visits = gone.visits.filter((v) => v.id !== 'v1')
      return problem(404, 'not_found')
    }
    app(gone)
    await waitFor(
      () =>
        expect(screen.getAllByRole('listitem', { name: 'Site visit' }).length).toBeGreaterThan(0),
      { timeout: 3000 },
    )
    event('Site visit').focus()
    await userEvent.setup().keyboard(' {ArrowRight} ')
    await waitFor(() =>
      expect(notice()).toContain('Site visit was removed or is no longer visible to you.'),
    )
  })

  it('all-day calendars: pointer drop on another day writes dates only', async () => {
    const trips = resource({
      name: 'Trip',
      path: 'visits',
      titleField: 'title',
      fields: [
        field({ name: 'title', type: 'string', label: 'Title' }),
        field({ name: 'start_on', type: 'date', label: 'Start', sortable: true }),
        field({ name: 'end_on', type: 'date', label: 'End' }),
      ],
    })
    const server = viewServer()
    server.manifest = viewManifest({
      resources: [trips],
      screens: [
        {
          ...calendarEntry,
          resource: 'Trip',
          start: 'start_on',
          end: 'end_on',
          endNullable: false,
          allDay: true,
        },
      ],
    })
    server.visits = [
      { id: 't1', title: 'Offsite', start_on: '2026-03-03', end_on: '2026-03-04' } as never,
    ]
    app(server)
    const item = await screen.findByRole('listitem', { name: 'Offsite' }, { timeout: 3000 })
    expect(screen.queryByText(/Times in/)).toBeNull()
    const data = { setData: () => undefined, effectAllowed: '', dropEffect: '' }
    fireEvent.dragStart(item, { dataTransfer: data })
    fireEvent.dragOver(day('2026-03-24'), { dataTransfer: data })
    fireEvent.drop(day('2026-03-24'), { dataTransfer: data })
    await waitFor(() => expect(server.writes).toHaveLength(1))
    expect(server.writes[0]?.body).toEqual({ start_on: '2026-03-24', end_on: '2026-03-25' })
  })
})

describe('calendar helpers', () => {
  it('resolveTimeZone keeps a known zone and falls back for an unknown one', () => {
    expect(resolveTimeZone('Asia/Kolkata')).toBe('Asia/Kolkata')
    expect(resolveTimeZone('Mars/Olympus')).not.toBe('Mars/Olympus')
    expect(resolveTimeZone('')).not.toBe('')
  })

  it('dayDistance, inputValueOf and rescheduleFromInput', () => {
    expect(dayDistance('2026-03-28', '2026-04-02')).toBe(5)
    expect(
      inputValueOf({ start: '2026-03-10T08:00:00.000Z', end: null }, false, 'Europe/Berlin'),
    ).toBe('2026-03-10T09:00')
    expect(inputValueOf({ start: '2026-03-10', end: null }, true, 'UTC')).toBe('2026-03-10')
    expect(
      rescheduleFromInput({ start: '2026-03-01', end: '2026-03-03' }, '2026-03-10', true, 'UTC'),
    ).toEqual({ start: '2026-03-10', end: '2026-03-12' })
    expect(
      rescheduleFromInput({ start: '2026-03-01', end: null }, '2026-02-30', true, 'UTC'),
    ).toBeUndefined()
    expect(
      rescheduleFromInput({ start: '2026-03-01', end: null }, 'tomorrow', true, 'UTC'),
    ).toBeUndefined()
    expect(
      rescheduleFromInput(
        { start: '2026-03-10T08:00:00.000Z', end: null },
        '2026-03-10T25:00',
        false,
        'UTC',
      ),
    ).toBeUndefined()
    expect(
      rescheduleFromInput(
        { start: '2026-03-10T08:00:00.000Z', end: null },
        '2026-03-10T10:15',
        false,
        'UTC',
      ),
    ).toEqual({ start: '2026-03-10T10:15:00.000Z' })
    // Across the DST change in Berlin (29 March), a 09:00 local start is 07:00Z.
    expect(
      rescheduleFromInput(
        { start: '2026-03-10T08:00:00.000Z', end: '2026-03-10T09:00:00.000Z' },
        '2026-03-30T09:00',
        false,
        'Europe/Berlin',
      ),
    ).toEqual({ start: '2026-03-30T07:00:00.000Z', end: '2026-03-30T08:00:00.000Z' })
  })
})

describe('resource-calendar: retries, paging bounds, in-flight moves', () => {
  it('Try again after a committed-but-unanswered move resends the same absolute body and key', async () => {
    const server = viewServer()
    server.visits = visits()
    const attempts: { body: unknown; key: string | undefined }[] = []
    server.respond = (url, method, body, headers) => {
      if (method !== 'PATCH') return undefined
      attempts.push({ body, key: headers['idempotency-key'] })
      if (attempts.length === 1) {
        // The server commits the move, but the answer is lost.
        const row = server.visits.find((v) => `/api/visits/${v.id}` === url.pathname)
        if (row !== undefined) Object.assign(row, body)
        return problem(504, 'gateway_timeout')
      }
      return undefined
    }
    app(server)
    await ready()
    event('Site visit').focus()
    await userEvent.setup().keyboard(' {ArrowRight}{ArrowRight}{ArrowRight} ')
    const retry = await screen.findByRole('button', { name: 'Try again' }, { timeout: 3000 })
    // The range reloads (the event is shown where the server has it) before Try again.
    await waitFor(() =>
      expect(
        within(day('2026-03-13')).getByRole('listitem', { name: 'Site visit' }),
      ).toBeInTheDocument(),
    )
    await userEvent.setup().click(retry)
    await waitFor(() => expect(attempts).toHaveLength(2))
    expect(attempts[1]).toEqual(attempts[0])
    expect(server.visits.find((v) => v.id === 'v1')?.starts_at).toBe('2026-03-13T08:00:00.000Z')
  })

  it('pages stop at the budget and when the server repeats itself', async () => {
    const server = viewServer()
    const row = { id: 'v1', title: 'Loop', starts_at: '2026-03-10T08:00:00.000Z', ends_at: null }
    server.respond = (url, method) =>
      method === 'GET' && url.pathname === '/api/visits'
        ? json({
            data: [row],
            meta: {
              page: {
                number: Number(url.searchParams.get('page[number]')),
                size: 1,
                hasMore: true,
              },
            },
          })
        : undefined
    server.manifest = viewManifest({
      screens: [{ ...calendarEntry, pageSize: 1, maxEvents: 1000 }],
    })
    app(server)
    await screen.findByText(
      'There are more events than shown. Narrow the range.',
      {},
      { timeout: 3000 },
    )
    expect(visitCalls(server).length).toBeLessThanOrEqual(4)
  })

  it('a 429 rolls back and reloads the range only after Retry-After', async () => {
    const server = viewServer()
    server.visits = visits()
    server.respond = (_url, method) =>
      method === 'PATCH' ? problem(429, 'too_many_requests', {}, { 'retry-after': '7' }) : undefined
    app(server)
    await ready()
    await waitFor(() => expect(visitCalls(server)).toHaveLength(2))
    // Only the 7-second timers are held: the check below can't race the wall clock.
    const timers = holdTimers(7000)
    try {
      event('Site visit').focus()
      await userEvent.setup().keyboard(' {ArrowRight} ')
      await waitFor(() => expect(notice()).toContain('try again in 7 seconds'))
      expect(within(day('2026-03-10')).getByRole('listitem', { name: 'Site visit' })).toBeVisible()
      await waitFor(() => expect(timers.pending()).toBeGreaterThan(0))
      expect(visitCalls(server)).toHaveLength(2)
      await act(async () => timers.release())
      await waitFor(() => expect(visitCalls(server)).toHaveLength(4))
    } finally {
      timers.restore()
    }
  })

  it('a second drag of an event whose move is still out sends nothing, even after a reload', async () => {
    const server = viewServer()
    server.visits = visits()
    let release: (() => void) | undefined
    server.respond = (_url, method) =>
      method === 'PATCH'
        ? new Promise<Response>((resolve) => {
            release = () =>
              resolve(
                json({
                  data: {
                    ...visits()[0],
                    starts_at: '2026-03-11T08:00:00.000Z',
                    ends_at: '2026-03-11T09:00:00.000Z',
                  },
                }),
              )
          })
        : undefined
    app(server)
    await ready()
    const user = userEvent.setup()
    event('Site visit').focus()
    await user.keyboard(' {ArrowRight} ')
    await waitFor(() => expect(release).toBeDefined())
    // Next month and back: the range reloads from the server while the move is out.
    await user.click(screen.getByRole('button', { name: 'Next month' }))
    await user.click(screen.getByRole('button', { name: 'Previous month' }))
    await waitFor(() => expect(visitCalls(server).length).toBeGreaterThanOrEqual(6))
    await waitFor(() => expect(event('Site visit')).toBeInTheDocument())
    event('Site visit').focus()
    await user.keyboard(' {ArrowRight} ')
    expect(server.calls.filter((c) => c.startsWith('PATCH'))).toHaveLength(1)
    // The move outlived a reload, so the range loads once more afterwards.
    const before = visitCalls(server).length
    await act(async () => release?.())
    await waitFor(() => expect(visitCalls(server).length).toBeGreaterThan(before))
  })
})

describe('resource-calendar: hostile data', () => {
  it('titles are plain text: no markup, bidi or control characters reach the grid or the live region', async () => {
    const server = viewServer()
    server.visits = [
      {
        id: 'h1',
        title: '<img src=x onerror=alert(1)>\u202Eevil\u0007',
        starts_at: '2026-03-10T08:00:00.000Z',
        ends_at: '2026-03-10T09:00:00.000Z',
      },
      {
        id: 'h2',
        title: '',
        starts_at: '2026-03-12T08:00:00.000Z',
        ends_at: '2026-03-12T09:00:00.000Z',
      },
    ]
    app(server)
    await screen.findByRole('heading', { level: 1, name: 'Visits' }, { timeout: 3000 })
    const first = await screen.findByRole(
      'listitem',
      { name: '<img src=x onerror=alert(1)> evil' },
      { timeout: 3000 },
    )
    expect(document.querySelector('[data-sv-part="calendar-grid"] img')).toBeNull()
    expect(screen.getByRole('listitem', { name: '#h2' })).toBeInTheDocument()
    first.focus()
    await userEvent.setup().keyboard(' ')
    await waitFor(() => expect(live().textContent).toContain('<img src=x onerror=alert(1)> evil'))
    expect(live().textContent).not.toContain('\u202E')
    expect(live().textContent).not.toContain('\u0007')
  })
})
