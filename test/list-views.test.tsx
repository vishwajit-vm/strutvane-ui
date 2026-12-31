// @vitest-environment jsdom
// RFC-0037 G3: a resource's list page switches between its table and the boards and calendars over
// it (`listViews`). The chosen mode is `?view=`, never passed to the table's list request; a mode
// this actor can't use is never offered; without a configuration the list is a table.
import { render, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ListViewsConfig } from '../src/core/list-views.ts'
import { StrutvaneApp } from '../src/react/StrutvaneApp.tsx'
import { resource } from './fixtures/manifest.ts'
import {
  dealResource,
  type ViewServer,
  viewManifest,
  viewServer,
  visitResource,
} from './fixtures/resource-view-server.ts'
import { axeViolations } from './helpers.tsx'

beforeEach(() => window.history.replaceState(null, '', '/'))
afterEach(() => window.history.replaceState(null, '', '/'))

const app = (server: ViewServer, path: string, listViews?: ListViewsConfig) => {
  window.history.replaceState(null, '', path)
  return render(
    <StrutvaneApp
      apiUrl="/api"
      appName="Northwind"
      fetch={server.fetch}
      tenancy={false}
      {...(listViews !== undefined ? { listViews } : {})}
    />,
  )
}

const modes = () => screen.getByRole('navigation', { name: 'Views of Deals' })

describe('list view modes', () => {
  it('offers Table and the board; switching keeps ?view= out of the table request; axe', async () => {
    const server = viewServer()
    const { container } = app(server, '/deals?sort=name', {
      Deal: ['table', 'resource-views.pipeline'],
    })
    await screen.findByText('lead deal 1', {}, { timeout: 3000 })
    const table = within(modes()).getByRole('link', { name: 'Table' })
    const pipeline = within(modes()).getByRole('link', { name: 'Pipeline' })
    expect(table).toHaveAttribute('aria-current', 'page')
    expect(table).toHaveAttribute('href', '/deals')
    expect(pipeline).toHaveAttribute('href', '/deals?view=resource-views.pipeline')
    expect(
      server.calls.filter((c) => c.startsWith('GET /api/deals')).every((c) => !c.includes('view=')),
    ).toBe(true)
    expect(await axeViolations(container)).toEqual([])

    const user = userEvent.setup()
    await user.click(pipeline)
    await screen.findByRole('heading', { level: 1, name: 'Pipeline' }, { timeout: 3000 })
    expect(window.location.search).toBe('?view=resource-views.pipeline')
    expect(within(modes()).getByRole('link', { name: 'Pipeline' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    await waitFor(
      () => expect(screen.getByRole('listitem', { name: 'won deal 3' })).toBeInTheDocument(),
      { timeout: 3000 },
    )
    await user.click(within(modes()).getByRole('link', { name: 'Table' }))
    await waitFor(() => expect(window.location.pathname + window.location.search).toBe('/deals'))
    await screen.findByRole('columnheader', { name: /Name/ }, { timeout: 3000 })
  })

  it('the first configured mode is the default (a calendar list page)', async () => {
    const server = viewServer()
    server.visits = [
      { id: 'v1', title: 'Site visit', starts_at: new Date().toISOString(), ends_at: null },
    ]
    app(server, '/visits', { Visit: ['resource-views.visits', 'table'] })
    await screen.findByRole('heading', { level: 1, name: 'Visits' }, { timeout: 3000 })
    const nav = screen.getByRole('navigation', { name: 'Views of Visits' })
    expect(within(nav).getByRole('link', { name: 'Visits' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(screen.getByRole('link', { name: 'Table' })).toHaveAttribute(
      'href',
      '/visits?view=table',
    )
  })

  it('no switcher without a configuration, or when no other mode is usable', async () => {
    const server = viewServer()
    app(server, '/deals')
    await screen.findByText('lead deal 1', {}, { timeout: 3000 })
    expect(screen.queryByRole('navigation', { name: 'Views of Deals' })).toBeNull()

    const hidden = viewServer()
    hidden.manifest = viewManifest({
      resources: [
        resource({
          ...dealResource,
          fields: dealResource.fields.filter((f) => f.name !== 'amount'),
        }),
        visitResource,
      ],
    })
    app(hidden, '/deals?view=resource-views.pipeline', {
      Deal: ['table', 'resource-views.pipeline', 'resource-views.visits'],
    })
    await waitFor(() => expect(screen.getAllByText('lead deal 1').length).toBeGreaterThan(0), {
      timeout: 3000,
    })
    expect(screen.queryAllByRole('navigation', { name: 'Views of Deals' })).toHaveLength(0)
    expect(screen.queryByRole('heading', { level: 1, name: 'Pipeline' })).toBeNull()
  })
})
