/**
 * What the account screens (profile, security) share inside `<StrutvaneApp>`: the account client,
 * the person as `GET {auth}/user` reported them (and a way to ask again after a change), the
 * workspace list, and the summary the user menu shows.
 *
 * Internal: the app provides it while someone is signed in; app screens use `useSession()`.
 *
 * @module
 */
import { type Context, createContext, useContext } from 'react'
import type { AccountClient, AccountState } from '../../core/account-client.ts'
import type { AccountSummary } from '../../core/account-summary.ts'
import type { SessionTenant } from '../../core/session-client.ts'

/** The value of {@link AccountContext}. */
export interface AccountContextValue {
  readonly client: AccountClient
  /** `undefined` while loading; `null` when the server has no account endpoint (or signed out). */
  readonly state: AccountState | null | undefined
  /** The account could not be read (network, 5xx, malformed answer). */
  readonly failed: boolean
  /** Ask the server again (after a change that `/user` reflects, such as two-factor). */
  readonly refresh: () => Promise<void>
  readonly tenants: readonly SessionTenant[] | undefined
  readonly summary: AccountSummary
}

/** Provided by `<StrutvaneApp>` while someone is signed in. */
export const AccountContext: Context<AccountContextValue | null> =
  createContext<AccountContextValue | null>(null)

/** The account screens' shared state. */
export function useAccount(): AccountContextValue {
  const value = useContext(AccountContext)
  if (!value) throw new Error('The account screens must be rendered inside <StrutvaneApp>.')
  return value
}
