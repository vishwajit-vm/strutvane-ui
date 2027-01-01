// @vitest-environment jsdom
// <UserMenu> and <WorkspaceSwitcher> on their own (the plain design): the menu button pattern
// (keyboard, focus return, outside press, type-ahead, disabled items), the identity block, the
// app's own items, and the switcher at 1 and at 150 workspaces (search, cap, keyboard), each
// checked with axe.
import { screen, waitFor } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { type ReactElement, useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { summarizeAccount, WORKSPACE_LIST_LIMIT } from '../src/core/account-summary.ts'
import type { SessionTenant } from '../src/core/session-client.ts'
import { useStrutvane } from '../src/react/context.ts'
import { Router } from '../src/react/router.tsx'
import { isAppPath, UserMenu, type UserMenuGroup, userMenuEntries } from '../src/react/UserMenu.tsx'
import { WorkspaceSwitcher } from '../src/react/WorkspaceSwitcher.tsx'
import { axeViolations, renderWithUI } from './helpers.tsx'

const summary = summarizeAccount({
  actor: { id: 'u1', type: 'user', roles: ['admin'], tenantId: 't-2' },
  account: {
    user: { id: 'u1', name: 'Ada Lovelace', email: 'ada@acme.test' },
    impersonator: null,
    team: { id: 't-2', name: 'North', slug: 'north', role: 'owner' },
    roles: ['admin'],
  },
})

function Menu(props: {
  readonly onSignOut?: () => void
  readonly signingOut?: boolean
  readonly impersonation?: string
}): ReactElement {
  const [theme, setTheme] = useState('system')
  const groups: UserMenuGroup[] = [
    {
      id: 'account',
      entries: [
        { kind: 'link', id: 'profile', label: 'Profile', to: '/user/profile' },
        { kind: 'link', id: 'security', label: 'Security', to: '/user/security' },
      ],
    },
    { id: 'empty', entries: [] },
    {
      id: 'theme',
      label: 'Theme',
      entries: ['System', 'Light', 'Dark'].map((label) => ({
        kind: 'radio' as const,
        id: label,
        label,
        checked: theme === label.toLowerCase(),
        onSelect: () => setTheme(label.toLowerCase()),
      })),
    },
    {
      id: 'session',
      entries: [
        {
          kind: 'action',
          id: 'sign-out',
          label: 'Sign out',
          disabled: props.signingOut ?? false,
          onSelect: props.onSignOut ?? (() => undefined),
        },
      ],
    },
  ]
  return (
    <Router>
      <p data-testid="theme">{theme}</p>
      <UserMenu
        summary={summary}
        groups={groups}
        text={{
          button: 'Ada Lovelace: account menu',
          signedInAs: 'Signed in as',
          roles: 'Role: Admin',
          workspace: 'Workspace: North (Owner)',
          impersonation: props.impersonation,
        }}
      />
      <button type="button">After</button>
    </Router>
  )
}

const button = () => screen.getByRole('button', { name: 'Ada Lovelace: account menu' })

describe('<UserMenu>', () => {
  it('shows the initials and name; opens on click with who is signed in, and passes axe', async () => {
    const { container } = renderWithUI(<Menu />)
    const user = userEvent.setup()
    expect(button()).toHaveAttribute('aria-haspopup', 'menu')
    expect(button()).toHaveAttribute('aria-expanded', 'false')
    expect(button()).toHaveTextContent('ALAda Lovelace')
    await user.click(button())
    const menu = screen.getByRole('menu', { name: 'Ada Lovelace: account menu' })
    expect(button()).toHaveAttribute('aria-expanded', 'true')
    expect(button()).toHaveAttribute('aria-controls', menu.id)
    // The identity block describes the menu: a screen reader reads it on opening.
    const identity = document.getElementById(menu.getAttribute('aria-describedby') ?? '')
    expect(identity).toHaveTextContent(
      'Signed in as Ada Lovelaceada@acme.testRole: AdminWorkspace: North (Owner)',
    )
    expect(screen.getByRole('menuitem', { name: 'Profile' })).toHaveFocus()
    expect(screen.getByRole('group', { name: 'Theme' })).toBeInTheDocument()
    // Empty groups draw nothing: three groups, two separators.
    expect(document.querySelectorAll('[data-sv-part="user-menu-separator"]')).toHaveLength(2)
    expect(document.querySelector('[data-sv-part="popover"]')).not.toBeNull()
    expect(await axeViolations(container)).toEqual([])
  })

  it('keyboard: arrows wrap, Home/End jump, a letter jumps, Escape returns focus to the button', async () => {
    renderWithUI(<Menu />)
    const user = userEvent.setup()
    button().focus()
    await user.keyboard('{ArrowUp}')
    expect(screen.getByRole('menuitem', { name: 'Sign out' })).toHaveFocus()
    await user.keyboard('{ArrowDown}')
    expect(screen.getByRole('menuitem', { name: 'Profile' })).toHaveFocus()
    await user.keyboard('{ArrowUp}')
    expect(screen.getByRole('menuitem', { name: 'Sign out' })).toHaveFocus()
    await user.keyboard('{Home}')
    expect(screen.getByRole('menuitem', { name: 'Profile' })).toHaveFocus()
    await user.keyboard('{End}')
    expect(screen.getByRole('menuitem', { name: 'Sign out' })).toHaveFocus()
    await user.keyboard('d')
    expect(screen.getByRole('menuitemradio', { name: 'Dark' })).toHaveFocus()
    await user.keyboard('s')
    expect(screen.getByRole('menuitem', { name: 'Sign out' })).toHaveFocus()
    await user.keyboard('s')
    expect(screen.getByRole('menuitem', { name: 'Security' })).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('menu')).toBeNull()
    expect(button()).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(screen.getByRole('menuitem', { name: 'Profile' })).toHaveFocus()
  })

  it('a radio item checks, closes and returns focus; Space chooses too', async () => {
    renderWithUI(<Menu />)
    const user = userEvent.setup()
    await user.click(button())
    expect(screen.getByRole('menuitemradio', { name: 'System' })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    await user.click(screen.getByRole('menuitemradio', { name: 'Dark' }))
    expect(screen.getByTestId('theme')).toHaveTextContent('dark')
    expect(button()).toHaveFocus()
    await user.keyboard('{ArrowDown}')
    await user.keyboard('l')
    await user.keyboard(' ')
    expect(screen.getByTestId('theme')).toHaveTextContent('light')
  })

  it('an action runs once and focus returns; a disabled one stays reachable but does nothing', async () => {
    const onSignOut = vi.fn()
    const { rerender } = renderWithUI(<Menu onSignOut={onSignOut} />)
    const user = userEvent.setup()
    await user.click(button())
    await user.click(screen.getByRole('menuitem', { name: 'Sign out' }))
    expect(onSignOut).toHaveBeenCalledOnce()
    expect(screen.queryByRole('menu')).toBeNull()
    rerender(<Menu onSignOut={onSignOut} signingOut />)
    await user.click(button())
    const item = screen.getByRole('menuitem', { name: 'Sign out' })
    expect(item).toHaveAttribute('aria-disabled', 'true')
    await user.keyboard('{End}')
    expect(item).toHaveFocus()
    await user.click(item)
    expect(onSignOut).toHaveBeenCalledOnce()
  })

  it('a link navigates in the app and closes the menu', async () => {
    renderWithUI(<Menu />)
    const user = userEvent.setup()
    await user.click(button())
    await user.click(screen.getByRole('menuitem', { name: 'Security' }))
    expect(window.location.pathname).toBe('/user/security')
    expect(screen.queryByRole('menu')).toBeNull()
    window.history.replaceState(null, '', '/')
  })

  it('closes on Tab (focus moves on), on a press outside, and on a second click', async () => {
    renderWithUI(<Menu />)
    const user = userEvent.setup()
    await user.click(button())
    await user.tab()
    expect(screen.queryByRole('menu')).toBeNull()
    await user.click(button())
    await user.click(screen.getByTestId('theme'))
    expect(screen.queryByRole('menu')).toBeNull()
    await user.click(button())
    await user.click(button())
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('says so while impersonating', async () => {
    renderWithUI(<Menu impersonation="Signed in by Root (impersonation)" />)
    await userEvent.setup().click(button())
    expect(document.querySelector('[data-sv-part="user-menu-impersonation"]')).toHaveTextContent(
      'Signed in by Root (impersonation)',
    )
  })
})

describe('the app’s own menu items', () => {
  it('keeps in-app links and actions, drops other origins and items the person may not use', () => {
    const onSelect = vi.fn()
    const entries = userMenuEntries(
      [
        { id: 'billing', label: 'Billing', to: '/billing' },
        { id: 'evil', label: 'Evil', to: '//evil.test/x' },
        { id: 'js', label: 'JS', to: 'javascript:alert(1)' },
        { id: 'back', label: 'Back', to: '/\\evil.test' },
        { id: 'help', label: 'Help', onSelect },
        { id: 'audit', label: 'Audit', to: '/audit', permission: 'audit.view' },
        { id: 'reports', label: 'Reports', to: '/reports', permission: 'reports.view' },
        { id: 'nothing', label: 'Nothing' },
      ],
      (permission) => permission === 'audit.view',
    )
    expect(entries.map((e) => e.id)).toEqual(['app-billing', 'app-help', 'app-audit'])
    // No `can`: anything behind a permission is left out (deny by default).
    expect(
      userMenuEntries([{ id: 'a', label: 'A', to: '/a', permission: 'x' }], undefined),
    ).toEqual([])
    expect(isAppPath('/ok')).toBe(true)
    expect(isAppPath('https://x.test')).toBe(false)
  })
})

const tenants = (count: number): SessionTenant[] =>
  Array.from({ length: count }, (_, i) => ({
    tenantId: `t-${i + 1}`,
    name: `Branch ${i + 1}`,
    slug: `branch-${i + 1}`,
    roles: i === 0 ? ['owner'] : ['member'],
  }))

function Switcher(props: {
  readonly count: number
  readonly onSwitch?: (id: string) => void
  readonly currentId?: string
}): ReactElement {
  const { t } = useStrutvane()
  return (
    <>
      <WorkspaceSwitcher
        tenants={tenants(props.count)}
        currentId={props.currentId ?? 't-1'}
        switching={false}
        onSwitch={props.onSwitch ?? (() => undefined)}
        locale="en"
        t={t}
        roleLabel={(role) => role.toUpperCase()}
      />
      <button type="button">Elsewhere</button>
    </>
  )
}

describe('<WorkspaceSwitcher>', () => {
  it('draws nothing without workspaces', () => {
    renderWithUI(<Switcher count={0} />)
    expect(document.querySelector('[data-sv-part="workspace-switcher"]')).toBeNull()
  })

  it('1 workspace: names it, lists it as current, no search; passes axe', async () => {
    const onSwitch = vi.fn()
    const { container } = renderWithUI(<Switcher count={1} onSwitch={onSwitch} />)
    const user = userEvent.setup()
    const trigger = screen.getByRole('button', { name: /^Workspace: Branch 1/ })
    await user.click(trigger)
    expect(screen.queryByRole('combobox')).toBeNull()
    const list = screen.getByRole('listbox', { name: 'Workspaces' })
    const option = screen.getByRole('option', { name: /Branch 1/ })
    expect(option).toHaveAttribute('aria-selected', 'true')
    expect(option).toHaveAttribute('data-sv-current', 'true')
    expect(option).toHaveTextContent('OWNER')
    expect(list).toHaveFocus()
    expect(await axeViolations(container)).toEqual([])
    // Choosing the current workspace changes nothing.
    await user.keyboard('{Enter}')
    expect(onSwitch).not.toHaveBeenCalled()
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(trigger).toHaveFocus()
  })

  it('150 workspaces: searchable, capped with a note, current first; typing narrows; Enter switches', async () => {
    const onSwitch = vi.fn()
    const { container } = renderWithUI(
      <Switcher count={150} currentId="t-120" onSwitch={onSwitch} />,
    )
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: /^Workspace: Branch 120/ }))
    const search = screen.getByRole('combobox', { name: 'Search workspaces' })
    expect(search).toHaveFocus()
    expect(screen.getAllByRole('option')).toHaveLength(WORKSPACE_LIST_LIMIT)
    expect(screen.getAllByRole('option')[0]).toHaveTextContent('Branch 120')
    expect(screen.getByText(`Showing ${WORKSPACE_LIST_LIMIT} of 150. Type to narrow the list.`))
    expect(await axeViolations(container)).toEqual([])

    await user.type(search, 'branch 14')
    // Branch 14 and 140–149.
    expect(screen.getAllByRole('option')).toHaveLength(11)
    await user.keyboard('{ArrowDown}')
    expect(search.getAttribute('aria-activedescendant')).toBe(screen.getAllByRole('option')[1]?.id)
    await user.keyboard('{End}') // End stays in the text field while searching
    await user.keyboard('{PageDown}{Enter}')
    expect(onSwitch).toHaveBeenCalledWith('t-149')

    await user.click(screen.getByRole('button', { name: /^Workspace:/ }))
    await user.type(screen.getByRole('combobox'), 'nowhere')
    expect(screen.queryAllByRole('option')).toHaveLength(0)
    expect(screen.getByText('No workspace matches “nowhere”.')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('keyboard without search: arrows, Home/End, and a click outside closes', async () => {
    const onSwitch = vi.fn()
    renderWithUI(<Switcher count={5} onSwitch={onSwitch} />)
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: /^Workspace:/ }))
    const list = screen.getByRole('listbox')
    await user.keyboard('{End}')
    expect(list.getAttribute('aria-activedescendant')).toBe(screen.getAllByRole('option')[4]?.id)
    await user.keyboard('{Home}{ArrowDown}{Enter}')
    expect(onSwitch).toHaveBeenCalledWith('t-2')
    await user.click(screen.getByRole('button', { name: /^Workspace:/ }))
    await user.click(screen.getAllByRole('option')[2] as HTMLElement)
    expect(onSwitch).toHaveBeenLastCalledWith('t-3')
    await user.click(screen.getByRole('button', { name: /^Workspace:/ }))
    await user.click(screen.getByRole('button', { name: 'Elsewhere' }))
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
  })
})
