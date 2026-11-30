/**
 * The signed-in session for app screens inside `<StrutvaneApp>` (an account page, an API-token
 * page…): the session client, the current actor, and the app's password prompt for sensitive
 * actions.
 *
 * @module
 */
import { type Context, createContext, useContext } from 'react'
import type { SessionActor, SessionClient } from '../core/session-client.ts'

/** What {@link useSession} returns. */
export interface SessionContextValue {
  /** The session client of the app (same URLs, credentials, headers and CSRF settings). */
  readonly client: SessionClient
  /** The signed-in actor. */
  readonly actor: SessionActor
  /**
   * Run a sensitive action; when the server answers `password_confirmation_required`, the app asks
   * for the password, confirms it and retries the action once. Rejects with
   * `PasswordConfirmationCancelledError` when the person cancels.
   */
  readonly withPasswordConfirmation: <T>(action: () => Promise<T>) => Promise<T>
}

/** Provided by `<StrutvaneApp>` while someone is signed in. */
export const SessionContext: Context<SessionContextValue | null> =
  createContext<SessionContextValue | null>(null)

/**
 * The signed-in session (inside `<StrutvaneApp>` app routes).
 *
 * @throws {Error} outside `<StrutvaneApp>`, or while nobody is signed in.
 *
 * @example
 * ```tsx
 * function NewToken() {
 *   const { client, withPasswordConfirmation } = useSession()
 *   const create = () => withPasswordConfirmation(() => client.createApiToken({ name: 'CI' }))
 *   return <button onClick={() => void create()}>New token</button>
 * }
 * ```
 */
export function useSession(): SessionContextValue {
  const value = useContext(SessionContext)
  if (!value)
    throw new Error(
      'useSession() must be called inside <StrutvaneApp> while someone is signed in (an app route); with auth={false} there is no session.',
    )
  return value
}
