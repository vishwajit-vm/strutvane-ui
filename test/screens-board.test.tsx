// @vitest-environment jsdom
// RFC-0037: the `resource-board` screen inside <StrutvaneApp>, against a fake framework API: lanes
// from the resource's own list route (at most 4 at once, Load more), keyboard and pointer drag and
// drop with polite announcements, "Move to…", the only write (a PATCH to the resource's own update
// route with the entry's columns only, XSRF + idempotency key), optimistic UI and its rollback for
// every answer, sequential shifts that stop at the first failure, and the fail-closed entry check.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { StrutvaneApp } from '../src/react/StrutvaneApp.tsx'
import { holdTimers } from './fixtures/held-timers.ts'
import { ALL, resource } from './fixtures/manifest.ts'
import {
  boardEntry,
  dealResource,
  json,
  makeDeals,
  problem,
  type ViewServer,
  viewManifest,
  viewServer,
  visitResource,
} from './fixtures/resource-view-server.ts'
import { axeViolations } from './helpers.tsx'

beforeEach(() => {
  window.history.replaceState(null, '', '/')
  document.cookie = 'XSRF-TOKEN=csrf-123'
})
afterEach(() => {
  window.history.replaceState(null, '', '/')
  document.cookie = 'XSRF-TOKEN=; max-age=0'
})

const app = (server: ViewServer, path = '/views/pipeline', extra: Record<string, unknown> = {}) => {
  window.history.replaceState(null, '', path)
  return render(
    <StrutvaneApp
      apiUrl="/api"
      appName="Northwind"
      fetch={server.fetch}
      tenancy={false}
      {...extra}
    />,
  )
}

const lane = (name: string) =>
  screen
    .getByRole('heading', { level: 2, name: new RegExp(`^${name}`) })
    .closest('[data-sv-part="board-lane"]') as HTMLElement
const card = (title: string) => screen.getByRole('listitem', { name: title })
const titlesIn = (name: string) =>
  [...lane(name).querySelectorAll('[data-sv-part="board-card-title"]')].map((n) => n.textContent)
const live = () => document.querySelector('[data-sv-screen-type] p[role="status"]') as HTMLElement
const notice = () => document.querySelector('[data-sv-part="move-notice"]')?.textContent ?? ''
const listCalls = (server: ViewServer) => server.calls.filter((c) => c.startsWith('GET /api/deals'))

const ready = async () => {
  await screen.findByRole('heading', { level: 1, name: 'Pipeline' }, { timeout: 3000 })
  await waitFor(() => expect(screen.getByText('won deal 3')).toBeInTheDocument(), { timeout: 3000 })
}

describe('resource-board: reading', () => {
  it('draws one labelled lane per entry lane from the list route; cards; axe', async () => {
    const server = viewServer()
    const { container } = app(server)
    await ready()
    // String labels and a { key, fallback } label (no catalog entry: the fallback).
    expect(lane('Lead')).toBeInTheDocument()
    expect(lane('Qualified')).toBeInTheDocument()
    expect(within(lane('Lead')).getByText('3 cards')).toBeInTheDocument()
    expect(titlesIn('Lead')).toEqual(['lead deal 1', 'lead deal 2', 'lead deal 3'])
    // cardFields go through the registry's cells, inside a <dl>.
    expect(within(card('lead deal 2')).getByText('Amount')).toBeInTheDocument()
    // One request per lane, to the descriptor's path, with the entry's filter, sort and page.
    const lead = listCalls(server).find((c) => c.includes('filter%5Bstage%5D%5Beq%5D=lead'))
    expect(lead).toBeDefined()
    const query = new URLSearchParams((lead ?? '').split('?')[1])
    expect(query.get('sort')).toBe('position,id')
    expect(query.get('page[size]')).toBe('25')
    expect(query.get('page[number]')).toBe('1')
    expect(listCalls(server)).toHaveLength(3)
    // No drag starts by itself; instructions are referenced by every card.
    const instructions = card('lead deal 1').getAttribute('aria-describedby') ?? ''
    expect(document.getElementById(instructions)?.textContent).toMatch(/Space|Enter/)
    expect(await axeViolations(container)).toEqual([])
  })

  it('loads at most four lanes at once', async () => {
    const stages = ['a', 'b', 'c', 'd', 'e', 'f']
    const server = viewServer()
    server.deals = makeDeals(1, stages)
    server.listDelay = 20
    const deals = resource({
      ...dealResource,
      fields: dealResource.fields.map((f) =>
        f.name === 'stage' ? { ...f, enumValues: stages } : f,
      ),
    })
    server.manifest = viewManifest({
      resources: [deals],
      screens: [
        { ...boardEntry, lanes: stages.map((value) => ({ value, label: value.toUpperCase() })) },
      ],
    })
    app(server)
    await waitFor(() => expect(screen.getByText('f deal 1')).toBeInTheDocument(), { timeout: 3000 })
    expect(listCalls(server)).toHaveLength(6)
    expect(server.peakInFlight).toBeLessThanOrEqual(4)
  })

  it('pages a lane with Load more, clamped to the entry page size', async () => {
    const server = viewServer()
    server.deals = makeDeals(30, ['lead'])
    app(server)
    await waitFor(() => expect(screen.getByText('lead deal 25')).toBeInTheDocument(), {
      timeout: 3000,
    })
    expect(screen.queryByText('lead deal 26')).toBeNull()
    await userEvent.setup().click(within(lane('Lead')).getByRole('button', { name: 'Load more' }))
    await waitFor(() => expect(screen.getByText('lead deal 30')).toBeInTheDocument())
    expect(listCalls(server).some((c) => c.includes('page%5Bnumber%5D=2'))).toBe(true)
    expect(within(lane('Lead')).queryByRole('button', { name: 'Load more' })).toBeNull()
  })

  it('a lane that fails says so with Try again; a 403 shows the not-found page', async () => {
    const server = viewServer()
    let fail = true
    server.respond = (url) =>
      url.pathname === '/api/deals' && url.searchParams.get('filter[stage][eq]') === 'won' && fail
        ? problem(500, 'internal_error')
        : undefined
    app(server)
    const alert = await within(await waitFor(() => lane('Won'))).findByRole(
      'alert',
      {},
      { timeout: 3000 },
    )
    fail = false
    await userEvent.setup().click(within(alert).getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(screen.getByText('won deal 1')).toBeInTheDocument())

    const denied = viewServer()
    denied.respond = (url) =>
      url.pathname === '/api/deals' ? problem(403, 'forbidden') : undefined
    app(denied)
    await screen.findAllByText(
      'This page does not exist, or you do not have access to it.',
      {},
      { timeout: 3000 },
    )
  })
})

describe('resource-board: fail closed (RFC-0037 §4.6)', () => {
  const cases: [string, Record<string, unknown>][] = [
    ['an unknown resource', { resources: [visitResource] }],
    [
      'a field this actor cannot read',
      {
        resources: [
          resource({
            ...dealResource,
            fields: dealResource.fields.filter((f) => f.name !== 'amount'),
          }),
        ],
      },
    ],
    [
      'a lane the enum does not have',
      {
        resources: [
          resource({
            ...dealResource,
            fields: dealResource.fields.map((f) =>
              f.name === 'stage' ? { ...f, enumValues: ['lead', 'won'] } : f,
            ),
          }),
        ],
      },
    ],
    [
      'a sort key that is not sortable',
      {
        resources: [
          resource({
            ...dealResource,
            fields: dealResource.fields.map((f) =>
              f.name === 'position' ? { ...f, sortable: false } : f,
            ),
          }),
        ],
      },
    ],
    [
      'a resource that is not listable',
      { resources: [resource({ ...dealResource, capabilities: { ...ALL, list: false } })] },
    ],
  ]
  for (const [name, extra] of cases)
    it(`shows "not available" and requests nothing for ${name}`, async () => {
      const server = viewServer()
      server.manifest = viewManifest(extra as Parameters<typeof viewManifest>[0])
      app(server)
      await screen.findByText('This view is not available to you.', {}, { timeout: 3000 })
      expect(listCalls(server)).toEqual([])
    })

  it('a resource this actor cannot update gets no drag, no Move to…, and no write', async () => {
    const server = viewServer()
    server.manifest = viewManifest({
      resources: [resource({ ...dealResource, capabilities: { ...ALL, update: false } })],
    })
    app(server)
    await ready()
    expect(screen.queryByRole('button', { name: /^Move to… / })).toBeNull()
    expect(card('lead deal 1')).toHaveAttribute('draggable', 'false')
    card('lead deal 1').focus()
    await userEvent.setup().keyboard(' ')
    expect(card('lead deal 1')).not.toHaveAttribute('data-sv-state')
    expect(server.writes).toEqual([])
  })

  it('a column the move writes that is readOnly makes the board read-only', async () => {
    const server = viewServer()
    server.manifest = viewManifest({
      resources: [
        resource({
          ...dealResource,
          fields: dealResource.fields.map((f) =>
            f.name === 'position' ? { ...f, readOnly: true } : f,
          ),
        }),
      ],
    })
    app(server)
    await ready()
    expect(screen.queryByRole('button', { name: /^Move to… / })).toBeNull()
  })
})

describe('resource-board: moving', () => {
  it('keyboard: Space lifts, arrows move, Space drops; every step announced; focus stays', async () => {
    const server = viewServer()
    app(server)
    await ready()
    const user = userEvent.setup()
    card('lead deal 1').focus()
    await user.keyboard(' ')
    await waitFor(() => expect(live().textContent).toMatch(/lead deal 1/))
    expect(card('lead deal 1')).toHaveAttribute('data-sv-state', 'lifted')
    await user.keyboard('{ArrowRight}')
    await waitFor(() => expect(live().textContent).toBe('lead deal 1: Qualified, position 1 of 4.'))
    expect(within(lane('Qualified')).getByText('Drop here')).toBeInTheDocument()
    await user.keyboard('{ArrowDown}')
    await waitFor(() => expect(live().textContent).toBe('lead deal 1: Qualified, position 2 of 4.'))
    await user.keyboard(' ')
    await waitFor(() => expect(server.writes).toHaveLength(1))
    await waitFor(() =>
      expect(live().textContent).toBe('Moved lead deal 1 to Qualified, position 2 of 4.'),
    )
    expect(titlesIn('Qualified')).toEqual([
      'qualified deal 1',
      'lead deal 1',
      'qualified deal 2',
      'qualified deal 3',
    ])
    await waitFor(() => expect(document.activeElement).toBe(card('lead deal 1')))
    // The only write: the descriptor's path, the entry's columns only, XSRF + idempotency key.
    const [write] = server.writes
    expect(write?.path).toBe('/api/deals/d-lead-1')
    expect(Object.keys(write?.body ?? {}).sort()).toEqual(['position', 'stage'])
    expect(write?.body).toEqual({ stage: 'qualified', position: 1536 })
    expect(write?.headers['x-xsrf-token']).toBe('csrf-123')
    expect(write?.headers['idempotency-key']).toMatch(/.{8,}/)
    await waitFor(() => expect(card('lead deal 1')).not.toHaveAttribute('data-sv-state'))
  })

  it('Escape cancels with an announcement and keeps focus; Tab cancels and moves on', async () => {
    const server = viewServer()
    app(server)
    await ready()
    const user = userEvent.setup()
    card('lead deal 2').focus()
    await user.keyboard(' ')
    await user.keyboard('{ArrowRight}')
    await user.keyboard('{Escape}')
    await waitFor(() =>
      expect(live().textContent).toBe('Move cancelled. lead deal 2 is back in Lead.'),
    )
    expect(document.activeElement).toBe(card('lead deal 2'))
    expect(card('lead deal 2')).not.toHaveAttribute('data-sv-state')
    await user.keyboard(' ')
    await user.keyboard('{Tab}')
    await waitFor(() => expect(live().textContent).toMatch(/cancelled/))
    expect(document.activeElement).not.toBe(card('lead deal 2'))
    expect(server.writes).toEqual([])
  })

  it('idle arrows move focus between cards and lanes with a roving tabindex', async () => {
    const server = viewServer()
    app(server)
    await ready()
    const user = userEvent.setup()
    expect(card('lead deal 1')).toHaveAttribute('tabindex', '0')
    expect(card('lead deal 2')).toHaveAttribute('tabindex', '-1')
    card('lead deal 1').focus()
    await user.keyboard('{ArrowDown}')
    expect(document.activeElement).toBe(card('lead deal 2'))
    await user.keyboard('{End}')
    expect(document.activeElement).toBe(card('lead deal 3'))
    await user.keyboard('{Home}')
    expect(document.activeElement).toBe(card('lead deal 1'))
    await user.keyboard('{ArrowRight}')
    expect(document.activeElement).toBe(card('qualified deal 1'))
    await user.keyboard('{ArrowLeft}')
    expect(document.activeElement).toBe(card('lead deal 1'))
    await user.keyboard('{ArrowUp}')
    expect(document.activeElement).toBe(card('lead deal 1'))
  })

  it('Move to… is the single-pointer alternative; Escape closes it and returns focus', async () => {
    const server = viewServer()
    app(server)
    await ready()
    const user = userEvent.setup()
    const toggle = screen.getByRole('button', { name: 'Move to… won deal 2' })
    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    const menu = screen.getByRole('group', { name: 'Lanes for won deal 2' })
    expect(within(menu).queryByRole('button', { name: 'Won' })).toBeNull()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(toggle).toHaveAttribute('aria-expanded', 'false'))
    await user.click(toggle)
    await user.click(
      within(screen.getByRole('group', { name: 'Lanes for won deal 2' })).getByRole('button', {
        name: 'Lead',
      }),
    )
    await waitFor(() => expect(server.writes).toHaveLength(1))
    expect(server.writes[0]?.body).toEqual({ stage: 'lead', position: 0 })
    expect(titlesIn('Lead')[0]).toBe('won deal 2')
  })

  it('pointer drag and drop sends the same move', async () => {
    const server = viewServer()
    app(server)
    await ready()
    const data = { setData: () => undefined, effectAllowed: '', dropEffect: '' }
    fireEvent.dragStart(card('qualified deal 3'), { dataTransfer: data })
    const list = lane('Won').querySelector('[data-sv-part="board-cards"]') as HTMLElement
    fireEvent.dragOver(list, { dataTransfer: data, clientY: 10_000 })
    expect(within(lane('Won')).getByText('Drop here')).toBeInTheDocument()
    fireEvent.drop(list, { dataTransfer: data, clientY: 10_000 })
    await waitFor(() => expect(server.writes).toHaveLength(1))
    expect(server.writes[0]?.body).toEqual({ stage: 'won', position: 4096 })
    expect(titlesIn('Won').at(-1)).toBe('qualified deal 3')
  })

  it('a board without position only changes the lane; a drop in the same lane is a cancel', async () => {
    const server = viewServer()
    const { position: _p, positionKind: _k, ...entry } = boardEntry
    server.manifest = viewManifest({ screens: [{ ...entry, sort: ['name'] }] })
    app(server)
    await ready()
    const user = userEvent.setup()
    card('lead deal 1').focus()
    await user.keyboard(' {ArrowDown} ')
    await waitFor(() => expect(live().textContent).toMatch(/cancelled/))
    expect(server.writes).toEqual([])
    await user.keyboard(' {ArrowRight} ')
    await waitFor(() => expect(server.writes).toHaveLength(1))
    expect(server.writes[0]?.body).toEqual({ stage: 'qualified' })
  })

  it('shifts are sent one by one and stop at the first failure, with no compensating writes', async () => {
    const server = viewServer()
    server.deals = makeDeals(3, ['lead', 'qualified', 'won']).map((d) =>
      d.stage === 'won' ? { ...d, position: Number(d.id.at(-1)) } : d,
    )
    let patches = 0
    server.respond = (_url, method) => {
      if (method !== 'PATCH') return undefined
      patches += 1
      return patches === 2 ? problem(503, 'service_unavailable') : undefined
    }
    app(server)
    await ready()
    const user = userEvent.setup()
    card('lead deal 1').focus()
    // Won positions are 1, 2, 3: dropping at index 1 needs the moving card plus two shifts.
    await user.keyboard(' {ArrowRight}{ArrowRight}{ArrowDown} ')
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument(),
    )
    expect(patches).toBe(2)
    expect(server.writes).toHaveLength(1)
    expect(server.writes[0]?.body).toEqual({ stage: 'won', position: 2 })
    // Rolled back on screen; the lanes reload (the first update reached the server).
    await waitFor(() => expect(listCalls(server).length).toBeGreaterThan(3))
    expect(server.calls.filter((c) => c.startsWith('PATCH'))).toHaveLength(2)
  })
})

describe('resource-board: failed moves roll back (RFC-0037 §5.3)', () => {
  const move = async (server: ViewServer) => {
    app(server)
    await ready()
    card('lead deal 1').focus()
    await userEvent.setup().keyboard(' {ArrowRight} ')
  }

  it('422: back where it was, with the server reason as text', async () => {
    const server = viewServer()
    server.respond = (_url, method) =>
      method === 'PATCH'
        ? problem(422, 'validation_failed', { detail: 'Deals in <b>Lead</b> need an owner.\u202E' })
        : undefined
    await move(server)
    await waitFor(() =>
      expect(notice()).toContain('could not be moved: Deals in <b>Lead</b> need an owner.'),
    )
    expect(document.querySelector('[data-sv-part="move-notice"] b')).toBeNull()
    expect(notice()).not.toContain('\u202E')
    await waitFor(() => expect(titlesIn('Lead')[0]).toBe('lead deal 1'))
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    expect(listCalls(server)).toHaveLength(3)
  })

  it('404: the card is removed and the user told', async () => {
    const server = viewServer()
    server.respond = (_url, method) => {
      if (method !== 'PATCH') return undefined
      server.deals = server.deals.filter((d) => d.id !== 'd-lead-1')
      return problem(404, 'not_found')
    }
    await move(server)
    await waitFor(() =>
      expect(notice()).toContain('lead deal 1 was removed or is no longer visible to you.'),
    )
    await waitFor(() => expect(screen.queryByRole('listitem', { name: 'lead deal 1' })).toBeNull())
  })

  it('409: rolled back and every touched lane reloaded', async () => {
    const server = viewServer()
    server.respond = (_url, method) => (method === 'PATCH' ? problem(409, 'conflict') : undefined)
    await move(server)
    await waitFor(() =>
      expect(notice()).toContain('Someone else changed this list. It was reloaded.'),
    )
    await waitFor(() => expect(listCalls(server)).toHaveLength(5))
  })

  it('429: Try again appears only after Retry-After', async () => {
    const server = viewServer()
    let throttled = true
    server.respond = (_url, method) =>
      method === 'PATCH' && throttled
        ? problem(429, 'too_many_requests', {}, { 'retry-after': '1' })
        : undefined
    await move(server)
    await waitFor(() => expect(notice()).toContain('try again in 1 second'), { timeout: 3000 })
    await waitFor(() => expect(titlesIn('Lead')[0]).toBe('lead deal 1'))
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    const retry = await screen.findByRole('button', { name: 'Try again' }, { timeout: 2500 })
    throttled = false
    await userEvent.setup().click(retry)
    await waitFor(() => expect(server.writes).toHaveLength(1))
    expect(server.writes[0]?.body).toEqual({ stage: 'qualified', position: 0 })
  })

  it('no answer: Try again resends the same columns', async () => {
    const server = viewServer()
    let down = true
    server.respond = (_url, method) => {
      if (method === 'PATCH' && down) throw new TypeError('Failed to fetch')
      return undefined
    }
    await move(server)
    const retry = await screen.findByRole('button', { name: 'Try again' }, { timeout: 3000 })
    await waitFor(() => expect(titlesIn('Lead')[0]).toBe('lead deal 1'))
    down = false
    await userEvent.setup().click(retry)
    await waitFor(() => expect(server.writes).toHaveLength(1))
    await waitFor(() => expect(titlesIn('Qualified')[0]).toBe('lead deal 1'))
  })

  it('401: rolled back and "sign in again" opens', async () => {
    const server = viewServer()
    server.respond = (_url, method) =>
      method === 'PATCH' ? problem(401, 'unauthenticated') : undefined
    await move(server)
    await waitFor(() =>
      expect(notice()).toContain('Your session ended. Sign in again to keep working.'),
    )
    await screen.findByRole('heading', { name: 'Sign in again' }, { timeout: 3000 })
  })

  it('one move per card: a second lift while the first is saving does nothing', async () => {
    const server = viewServer()
    let release: (() => void) | undefined
    server.respond = (_url, method) =>
      method === 'PATCH'
        ? new Promise<Response>((resolve) => {
            release = () =>
              resolve(json({ data: { ...server.deals[0], stage: 'qualified', position: 512 } }))
          })
        : undefined
    app(server)
    await ready()
    const user = userEvent.setup()
    card('lead deal 1').focus()
    await user.keyboard(' {ArrowRight} ')
    await waitFor(() => expect(card('lead deal 1')).toHaveAttribute('data-sv-state', 'saving'))
    await user.keyboard(' ')
    expect(card('lead deal 1')).toHaveAttribute('data-sv-state', 'saving')
    expect(screen.queryByRole('button', { name: 'Move to… lead deal 1' })).toBeNull()
    await act(async () => release?.())
    await waitFor(() => expect(card('lead deal 1')).not.toHaveAttribute('data-sv-state'))
    expect(server.calls.filter((c) => c.startsWith('PATCH'))).toHaveLength(1)
  })
})

describe('resource-board: hostile data', () => {
  it('titles are plain text: no markup, bidi or control characters reach the page or the live region', async () => {
    const server = viewServer()
    server.deals = [
      {
        id: 'x1',
        name: '<img src=x onerror=alert(1)>\u202Eevil\u0007',
        amount: 1,
        stage: 'lead',
        position: 1024,
      },
      { id: 'x2', name: '', amount: 2, stage: 'lead', position: 2048 },
    ]
    app(server)
    await screen.findByRole('heading', { level: 1, name: 'Pipeline' }, { timeout: 3000 })
    const first = await screen.findByRole(
      'listitem',
      { name: '<img src=x onerror=alert(1)> evil' },
      { timeout: 3000 },
    )
    expect(first.querySelector('img')).toBeNull()
    expect(screen.getByRole('listitem', { name: '#x2' })).toBeInTheDocument()
    first.focus()
    await userEvent.setup().keyboard(' ')
    await waitFor(() => expect(live().textContent).toContain('<img src=x onerror=alert(1)> evil'))
    expect(live().textContent).not.toContain('\u202E')
    expect(live().textContent).not.toContain('\u0007')
  })

  it('an extra column in the entry is never written; a key with a slash is encoded once', async () => {
    const server = viewServer()
    server.deals = [{ id: 'a/b', name: 'slashed', amount: 1, stage: 'lead', position: 1024 }]
    server.manifest = viewManifest({
      screens: [{ ...boardEntry, amount: 'x', __proto__: { stage: 'won' } }],
    })
    app(server)
    const item = await screen.findByRole('listitem', { name: 'slashed' }, { timeout: 3000 })
    item.focus()
    await userEvent.setup().keyboard(' {ArrowRight} ')
    await waitFor(() => expect(server.writes).toHaveLength(1))
    expect(server.writes[0]?.path).toBe('/api/deals/a%2Fb')
    expect(Object.keys(server.writes[0]?.body ?? {}).sort()).toEqual(['position', 'stage'])
  })

  it('an unknown screen type is still dropped (degrades gracefully)', async () => {
    const server = viewServer()
    server.manifest = viewManifest({
      screens: [
        { ...boardEntry, type: 'resource-gantt' },
        { ...boardEntry, typeVersion: 2, id: 'v2', path: '/views/v2' },
      ],
    })
    app(server, '/views/pipeline')
    await screen.findAllByText(
      'This page does not exist, or you do not have access to it.',
      {},
      { timeout: 3000 },
    )
    expect(listCalls(server)).toEqual([])
  })
})

describe('resource-board: retries and in-flight moves', () => {
  it('Try again resends the same bodies, row keys and idempotency keys from the failed step', async () => {
    const server = viewServer()
    server.deals = makeDeals(3, ['lead', 'qualified', 'won']).map((d) =>
      d.stage === 'won' ? { ...d, position: Number(d.id.at(-1)) } : d,
    )
    const attempts: { path: string; body: unknown; key: string | undefined }[] = []
    let failSecond = true
    server.respond = (url, method, body, headers) => {
      if (method !== 'PATCH') return undefined
      attempts.push({ path: url.pathname, body, key: headers['idempotency-key'] })
      if (attempts.length === 2 && failSecond) {
        failSecond = false
        return problem(503, 'service_unavailable')
      }
      return undefined
    }
    app(server)
    await ready()
    card('lead deal 1').focus()
    await userEvent.setup().keyboard(' {ArrowRight}{ArrowRight}{ArrowDown} ')
    const retry = await screen.findByRole('button', { name: 'Try again' }, { timeout: 3000 })
    await userEvent.setup().click(retry)
    await waitFor(() => expect(attempts).toHaveLength(4))
    // Step 2 again (same row, body and key), then step 3; step 1 is never sent twice.
    expect(attempts[2]).toEqual(attempts[1])
    expect(attempts.filter((a) => a.path === '/api/deals/d-lead-1')).toHaveLength(1)
    expect(new Set(attempts.map((a) => a.key)).size).toBe(3)
    await waitFor(() => expect(titlesIn('Won')).toContain('lead deal 1'))
  })

  it('a 429 does not reload at once; the lanes reload after Retry-After', async () => {
    const server = viewServer()
    server.respond = (_url, method) =>
      method === 'PATCH' ? problem(429, 'too_many_requests', {}, { 'retry-after': '7' }) : undefined
    app(server)
    await ready()
    await waitFor(() => expect(listCalls(server)).toHaveLength(3))
    // Only the 7-second timers are held: the check below can't race the wall clock.
    const timers = holdTimers(7000)
    try {
      card('lead deal 1').focus()
      await userEvent.setup().keyboard(' {ArrowRight} ')
      await waitFor(() => expect(notice()).toContain('try again in 7 seconds'))
      await waitFor(() => expect(timers.pending()).toBeGreaterThan(0))
      expect(listCalls(server)).toHaveLength(3)
      await act(async () => timers.release())
      // Both lanes of the move reload once the wait is over, and only then.
      await waitFor(() => expect(listCalls(server)).toHaveLength(5))
    } finally {
      timers.restore()
    }
  })

  it('a lane refused with 429 offers Retry only after Retry-After', async () => {
    const server = viewServer()
    let throttle = true
    server.respond = (url) =>
      url.pathname === '/api/deals' &&
      url.searchParams.get('filter[stage][eq]') === 'won' &&
      throttle
        ? problem(429, 'too_many_requests', {}, { 'retry-after': '7' })
        : undefined
    const timers = holdTimers(7000)
    try {
      app(server)
      const alert = await within(await waitFor(() => lane('Won'))).findByRole(
        'alert',
        {},
        { timeout: 3000 },
      )
      await waitFor(() => expect(timers.pending()).toBeGreaterThan(0))
      expect(within(alert).queryByRole('button', { name: 'Retry' })).toBeNull()
      await act(async () => timers.release())
      const retry = await within(alert).findByRole('button', { name: 'Retry' })
      throttle = false
      await userEvent.setup().click(retry)
      await waitFor(() => expect(screen.getByText('won deal 1')).toBeInTheDocument())
    } finally {
      timers.restore()
    }
  })

  it('a drop that would shift a card with its own move in flight is refused', async () => {
    const server = viewServer()
    server.deals = makeDeals(3, ['lead', 'qualified', 'won']).map((d) =>
      d.stage === 'won' ? { ...d, position: Number(d.id.at(-1)) } : d,
    )
    let release: (() => void) | undefined
    server.respond = (url, method) =>
      method === 'PATCH' && url.pathname === '/api/deals/d-won-1'
        ? new Promise<Response>((resolve) => {
            release = () => resolve(json({ data: { id: 'd-won-1', stage: 'won', position: 3 } }))
          })
        : undefined
    app(server)
    await ready()
    const user = userEvent.setup()
    // won deal 1 moves between 2 and 3: it takes 3 and shifts won deal 3 to 4 (held while out).
    card('won deal 1').focus()
    await user.keyboard(' {ArrowDown} ')
    await waitFor(() => expect(release).toBeDefined())
    // Dropping lead deal 1 between won deal 1 (3) and won deal 3 (4) would shift won deal 3 again.
    card('lead deal 1').focus()
    await user.keyboard(' {ArrowRight}{ArrowRight}{ArrowDown}{ArrowDown} ')
    await waitFor(() => expect(notice()).toContain('lead deal 1 could not be moved'))
    expect(server.calls.some((c) => c.startsWith('PATCH /api/deals/d-lead-1'))).toBe(false)
    await act(async () => release?.())
    await waitFor(() => expect(server.calls.filter((c) => c.startsWith('PATCH'))).toHaveLength(2))
  })

  it('a board that goes away mid-move sends no further steps', async () => {
    const server = viewServer()
    server.deals = makeDeals(3, ['lead', 'qualified', 'won']).map((d) =>
      d.stage === 'won' ? { ...d, position: Number(d.id.at(-1)) } : d,
    )
    let release: (() => void) | undefined
    server.respond = (_url, method) =>
      method === 'PATCH'
        ? new Promise<Response>((resolve) => {
            release = () => resolve(json({ data: { id: 'd-lead-1', stage: 'won', position: 2 } }))
          })
        : undefined
    const { unmount } = app(server)
    await ready()
    card('lead deal 1').focus()
    await userEvent.setup().keyboard(' {ArrowRight}{ArrowRight}{ArrowDown} ')
    await waitFor(() => expect(release).toBeDefined())
    unmount()
    await act(async () => release?.())
    await new Promise((r) => setTimeout(r, 50))
    expect(server.calls.filter((c) => c.startsWith('PATCH'))).toHaveLength(1)
  })

  it('a lane label key outside the add-on catalog never borrows an app message', async () => {
    const server = viewServer()
    server.manifest = viewManifest({
      screens: [
        {
          ...boardEntry,
          lanes: [
            { value: 'lead', label: { key: 'ui.screen.retry', fallback: 'Lead' } },
            { value: 'won', label: 'Won' },
          ],
        },
      ],
    })
    app(server)
    await waitFor(() => expect(lane('Lead')).toBeInTheDocument(), { timeout: 3000 })
    expect(lane('Won')).toBeInTheDocument()
  })
})
