/**
 * The pure parts of the user menu and the workspace switcher: the avatar's initials, who is signed
 * in with which roles, and the workspace list (sorted, searched, capped), so the React components
 * only render and the rules are tested without a DOM.
 *
 * Why a cap on the workspace list: an admin of a hospital group may belong to hundreds of branches.
 * Rendering all of them makes the popover slow to open and useless to scan; the search narrows it,
 * and the list says how many more match.
 *
 * Framework-free, like the rest of `core`.
 *
 * @module
 */
import type { AccountState } from './account-client.ts'
import { formatMessage, type MessageCatalog } from './messages.ts'
import type { SessionActor, SessionTenant } from './session-client.ts'

/**
 * Up to two initials for the avatar: the first letter of the first and the last word of the name,
 * else the first letter of the email address, else `?`. Works on code points, so a name in a
 * non-Latin script or with an emoji is not cut in half.
 *
 * @example
 * initialsOf('Ada Lovelace', 'ada@acme.test') // 'AL'
 * initialsOf('', 'bob@acme.test') // 'B'
 */
export function initialsOf(
  name: string | undefined,
  email: string | undefined,
  locale = 'en',
): string {
  const first = (word: string) => Array.from(word)[0] ?? ''
  const words = (name ?? '').trim().split(/\s+/u).filter(Boolean)
  const letters =
    words.length === 0
      ? first((email ?? '').trim())
      : words.length === 1
        ? first(words[0] ?? '')
        : `${first(words[0] ?? '')}${first(words.at(-1) ?? '')}`
  return letters === '' ? '?' : letters.toLocaleUpperCase(locale)
}

/** Who is signed in, as the user menu shows it. */
export interface AccountSummary {
  /** The display name (the name, else the email, else `undefined` when auth told us nothing). */
  readonly name: string | undefined
  readonly email: string | undefined
  readonly initials: string
  /** Platform roles (from `GET {auth}/user`, else the actor's). */
  readonly platformRoles: readonly string[]
  /** The current workspace, or `undefined` when none is chosen (or teams are off). */
  readonly workspace: { readonly id: string; readonly name: string } | undefined
  /** The person's roles in the current workspace (empty without one). */
  readonly workspaceRoles: readonly string[]
  /** The admin viewing the app as this person, when impersonating. */
  readonly impersonator: { readonly name: string } | undefined
}

/**
 * Put together what the user menu shows from the three sources it has: the actor (`/me`, always
 * there), the account (`/user`, when auth has it) and the workspace list (`/tenants`, with teams).
 * Each source may be missing; the summary then leaves the part out instead of guessing.
 *
 * @example
 * summarizeAccount({ actor, account, tenants }).workspace?.name // 'North branch'
 */
export function summarizeAccount(input: {
  readonly actor: SessionActor
  readonly account?: AccountState | null | undefined
  readonly tenants?: readonly SessionTenant[] | undefined
  readonly locale?: string
}): AccountSummary {
  const { actor, account, tenants } = input
  const user = account?.user
  const tenant = actor.tenantId ? tenants?.find((t) => t.tenantId === actor.tenantId) : undefined
  // The account's team is the session's team; trust it only when it is the actor's tenant (a
  // stale cache after a switch must not show the previous workspace).
  const team =
    account?.team && (actor.tenantId === undefined || account.team.id === actor.tenantId)
      ? account.team
      : undefined
  const workspaceId = actor.tenantId ?? team?.id
  const workspaceName = tenant?.name ?? team?.name
  const workspaceRoles = tenant?.roles ?? (team ? [team.role] : [])
  const name = user ? user.name.trim() || user.email : undefined
  return {
    name,
    email: user?.email,
    initials: initialsOf(user?.name, user?.email, input.locale),
    platformRoles: account ? account.roles : actor.roles,
    workspace:
      workspaceId !== undefined && workspaceName !== undefined
        ? { id: workspaceId, name: workspaceName }
        : undefined,
    workspaceRoles: workspaceId !== undefined ? workspaceRoles : [],
    impersonator: account?.impersonator
      ? { name: account.impersonator.name || account.impersonator.email }
      : undefined,
  }
}

/** How many workspaces the switcher lists at once (the search narrows the rest). */
export const WORKSPACE_LIST_LIMIT = 50

/** From this many workspaces on, the switcher shows a search field. */
export const WORKSPACE_SEARCH_THRESHOLD = 8

/** What {@link workspaceChoices} returns. */
export interface WorkspaceChoices {
  /** The workspaces to list, in order: the current one first, then by name. */
  readonly items: readonly SessionTenant[]
  /** How many match the search in total (more than `items.length` when capped). */
  readonly matching: number
}

/** Lower-case and strip accents, so "Zürich" matches "zurich". */
function fold(text: string, locale: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase(locale)
}

/**
 * The workspaces to list for `query`: those whose name or slug contains it (case and accents
 * ignored), the current one first, the rest by name in the viewer's locale, at most `limit`.
 *
 * @example
 * workspaceChoices(tenants, { currentId: 't-2', query: 'nor' }).items.map((t) => t.name)
 * // ['North', 'Norwich']
 */
export function workspaceChoices(
  tenants: readonly SessionTenant[],
  options: {
    readonly currentId?: string | undefined
    readonly query?: string
    readonly locale?: string
    readonly limit?: number
  } = {},
): WorkspaceChoices {
  const locale = options.locale ?? 'en'
  const needle = fold((options.query ?? '').trim(), locale)
  const collator = new Intl.Collator(locale, { sensitivity: 'base', numeric: true })
  const matches = tenants.filter(
    (t) =>
      needle === '' ||
      fold(t.name, locale).includes(needle) ||
      fold(t.slug ?? '', locale).includes(needle),
  )
  const sorted = [...matches].sort((a, b) => {
    if (a.tenantId === options.currentId) return -1
    if (b.tenantId === options.currentId) return 1
    return collator.compare(a.name, b.name) || collator.compare(a.tenantId, b.tenantId)
  })
  return {
    items: sorted.slice(0, Math.max(1, options.limit ?? WORKSPACE_LIST_LIMIT)),
    matching: matches.length,
  }
}

/**
 * The label of a role name: the catalog's `ui.role.<name>` when the app has one, else the name
 * made readable (`billing_admin` → `Billing admin`). Role names come from the app's
 * `config/auth.ts`, so the catalog is where an app gives them proper words and translations.
 *
 * @example
 * roleLabel('billing_admin', defaultMessages) // 'Billing admin'
 */
export function roleLabel(role: string, catalog: MessageCatalog, locale = 'en'): string {
  const key = `ui.role.${role}`
  if (Object.hasOwn(catalog, key)) return formatMessage(catalog, key, {}, locale)
  const words = role.replace(/[_\-.]+/g, ' ').trim()
  if (words === '') return role
  return `${(Array.from(words)[0] ?? '').toLocaleUpperCase(locale)}${words.slice(Array.from(words)[0]?.length ?? 0)}`
}
