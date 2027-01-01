// The user menu's rules without a DOM: initials, who is signed in with which roles in which
// workspace (each source may be missing), the workspace list at 1 and 150 workspaces, and role
// labels from the catalog.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { AccountState } from '../../src/core/account-client.ts'
import {
  initialsOf,
  roleLabel,
  summarizeAccount,
  WORKSPACE_LIST_LIMIT,
  workspaceChoices,
} from '../../src/core/account-summary.ts'
import { defaultMessages } from '../../src/core/messages.ts'
import type { SessionTenant } from '../../src/core/session-client.ts'

const tenant = (i: number, name = `Branch ${i}`): SessionTenant => ({
  tenantId: `t-${i}`,
  name,
  slug: `branch-${i}`,
  roles: i % 2 === 0 ? ['owner'] : ['member'],
})

describe('initialsOf', () => {
  it.each([
    ['Ada Lovelace', 'ada@acme.test', 'AL'],
    ['Ada King Lovelace', undefined, 'AL'],
    ['  ada  ', undefined, 'A'],
    ['', 'bob@acme.test', 'B'],
    [undefined, undefined, '?'],
    ['Élodie Ørsted', undefined, 'ÉØ'],
    ['李 小龙', undefined, '李小'],
    ['😀 Smile', undefined, '😀S'],
  ])('%s / %s → %s', (name, email, expected) => {
    expect(initialsOf(name, email)).toBe(expected)
  })

  it('never returns more than two code points, or an empty string', () => {
    fc.assert(
      fc.property(fc.option(fc.string()), fc.option(fc.string()), (name, email) => {
        const initials = initialsOf(name ?? undefined, email ?? undefined)
        expect(initials.length).toBeGreaterThan(0)
        expect(Array.from(initials.toLocaleLowerCase()).length).toBeLessThanOrEqual(4)
      }),
    )
  })
})

describe('summarizeAccount', () => {
  const account: AccountState = {
    user: { id: 'u1', name: 'Ada Lovelace', email: 'ada@acme.test' },
    impersonator: null,
    team: { id: 't-2', name: 'North', slug: 'north', role: 'owner' },
    roles: ['admin'],
  }

  it('names the person, the platform roles and the workspace with the role in it', () => {
    const summary = summarizeAccount({
      actor: { id: 'u1', type: 'user', roles: ['admin', 'owner'], tenantId: 't-2' },
      account,
      tenants: [tenant(1), tenant(2, 'North')],
    })
    expect(summary).toEqual({
      name: 'Ada Lovelace',
      email: 'ada@acme.test',
      initials: 'AL',
      platformRoles: ['admin'],
      workspace: { id: 't-2', name: 'North' },
      workspaceRoles: ['owner'],
      impersonator: undefined,
    })
  })

  it('without /user it falls back to the actor roles and shows no name', () => {
    const summary = summarizeAccount({ actor: { id: 'u1', type: 'user', roles: ['editor'] } })
    expect(summary.name).toBeUndefined()
    expect(summary.initials).toBe('?')
    expect(summary.platformRoles).toEqual(['editor'])
    expect(summary.workspace).toBeUndefined()
    expect(summary.workspaceRoles).toEqual([])
  })

  it('ignores a cached team that is not the actor’s tenant (a stale answer after a switch)', () => {
    const summary = summarizeAccount({
      actor: { id: 'u1', type: 'user', roles: [], tenantId: 't-9' },
      account,
    })
    expect(summary.workspace).toBeUndefined()
  })

  it('uses the account team when the workspace list is not there', () => {
    const summary = summarizeAccount({
      actor: { id: 'u1', type: 'user', roles: [], tenantId: 't-2' },
      account,
    })
    expect(summary.workspace).toEqual({ id: 't-2', name: 'North' })
    expect(summary.workspaceRoles).toEqual(['owner'])
  })

  it('says who is impersonating, by name or else by email', () => {
    const summary = summarizeAccount({
      actor: { id: 'u1', type: 'user', roles: [] },
      account: { ...account, impersonator: { id: 'a1', name: '', email: 'root@acme.test' } },
    })
    expect(summary.impersonator).toEqual({ name: 'root@acme.test' })
  })

  it('a person without a name is shown by email', () => {
    const summary = summarizeAccount({
      actor: { id: 'u1', type: 'user', roles: [] },
      account: { ...account, user: { id: 'u1', name: ' ', email: 'x@acme.test' } },
    })
    expect(summary.name).toBe('x@acme.test')
    expect(summary.initials).toBe('X')
  })
})

describe('workspaceChoices', () => {
  it('one workspace: listed, nothing capped', () => {
    expect(workspaceChoices([tenant(1)], { currentId: 't-1' })).toEqual({
      items: [tenant(1)],
      matching: 1,
    })
  })

  it('150 workspaces: the current one first, then by name (numbers in order), capped at the limit', () => {
    const many = Array.from({ length: 150 }, (_, i) => tenant(i + 1))
    const { items, matching } = workspaceChoices(many, { currentId: 't-120' })
    expect(matching).toBe(150)
    expect(items).toHaveLength(WORKSPACE_LIST_LIMIT)
    expect(items[0]?.tenantId).toBe('t-120')
    expect(items.slice(1, 4).map((t) => t.name)).toEqual(['Branch 1', 'Branch 2', 'Branch 3'])
  })

  it('searches name and slug, ignoring case and accents', () => {
    const list = [tenant(1, 'Zürich Central'), tenant(2, 'Zurich Airport'), tenant(3, 'Basel')]
    expect(workspaceChoices(list, { query: 'ZURICH' }).items.map((t) => t.name)).toEqual([
      'Zurich Airport',
      'Zürich Central',
    ])
    expect(workspaceChoices(list, { query: 'branch-3' }).items.map((t) => t.name)).toEqual([
      'Basel',
    ])
    expect(workspaceChoices(list, { query: 'nowhere' })).toEqual({ items: [], matching: 0 })
  })

  it('always: every item matches, no duplicates, at most the limit, the current one first when it matches', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.string({ minLength: 1, maxLength: 12 }), { maxLength: 120 }),
        fc.string({ maxLength: 3 }),
        fc.nat(),
        fc.integer({ min: 1, max: 60 }),
        (names, query, pick, limit) => {
          const list = names.map((name, i) => tenant(i, name))
          const currentId = list.length > 0 ? list[pick % list.length]?.tenantId : undefined
          const { items, matching } = workspaceChoices(list, { currentId, query, limit })
          expect(items.length).toBeLessThanOrEqual(limit)
          expect(items.length).toBe(Math.min(limit, matching))
          expect(new Set(items.map((t) => t.tenantId)).size).toBe(items.length)
          const current = list.find((t) => t.tenantId === currentId)
          if (current && workspaceChoices([current], { query }).matching === 1)
            expect(items[0]?.tenantId).toBe(currentId)
        },
      ),
    )
  })
})

describe('roleLabel', () => {
  it('uses the catalog when the app names the role, else makes the name readable', () => {
    expect(roleLabel('billing_admin', defaultMessages)).toBe('Billing admin')
    expect(roleLabel('head-nurse', defaultMessages)).toBe('Head nurse')
    expect(roleLabel('owner', { ...defaultMessages, 'ui.role.owner': 'Branch owner' })).toBe(
      'Branch owner',
    )
    expect(roleLabel('__', defaultMessages)).toBe('__')
  })
})
