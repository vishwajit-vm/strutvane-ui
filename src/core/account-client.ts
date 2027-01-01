/**
 * The account client: what the signed-in person's own screens need from `@strutvane/auth`, the
 * user menu, the profile page and the security page. Every call is one of auth's real routes
 * under `{auth}` (Fortify's names, auth 0.5.9 `src/engine/http/routes.ts` and the app provider):
 *
 * | call                          | route                                              |
 * |-------------------------------|----------------------------------------------------|
 * | {@link AccountClient.state}   | `GET /user` (person, platform roles, current team, impersonator) |
 * | {@link AccountClient.features}| `GET /features` (public booleans, RFC-0030 §3.3)   |
 * | `changePassword`              | `PUT /user/password` `{ current, password }`       |
 * | `resendVerification`          | `POST /email/verification-notification`            |
 * | `enableTwoFactor` …           | `POST|DELETE /user/two-factor-authentication`, `POST /user/confirmed-two-factor-authentication`, `POST /user/two-factor-recovery-codes` |
 * | `sessions` …                  | `GET /user/sessions`, `DELETE /user/sessions/:handle`, `DELETE /user/other-sessions` |
 * | `apiTokens` …                 | `GET /user/api-tokens`, `DELETE /user/api-tokens/:id` (create: the session client) |
 * | `passkeys` …                  | `GET /user/passkeys`, `DELETE /user/passkeys/:id`  |
 *
 * Failures are {@link ApiProblemError}s with auth's stable codes: 423
 * `password_confirmation_required` (wrap the call in `withPasswordConfirmation`), 422
 * `invalid_credentials` / `invalid_code` / `weak_password` / `validation_failed` with `issues`,
 * 409 `last_sign_in_method`, 403 `forbidden` (for example while impersonating: auth refuses every
 * security change then), 429 with `retryAfter`, and 404 when the feature is switched off (a
 * disabled feature has no routes). Secrets (recovery codes, a new token's plain text, the TOTP
 * secret) are returned to the caller only; nothing here stores or logs them.
 *
 * Framework-free, like the rest of `core`.
 *
 * @module
 */
import { passkeyFrom, personFrom, tokenFrom } from './auth-shapes.ts'
import {
  type AuthTransportOptions,
  createAuthCall,
  hasStatus,
  isObject,
  nullableString,
  unexpected,
} from './auth-transport.ts'
import type { ApiTokenSummary, PasskeySummary, SessionPerson } from './session-client.ts'

/** The signed-in person as `GET {auth}/user` reports them. */
export interface AccountPerson extends SessionPerson {
  /** Whether the email address is verified; `undefined` when the engine does not say. */
  readonly emailVerified?: boolean
  /** Whether two-factor authentication is on; `undefined` when the engine does not say. */
  readonly twoFactorEnabled?: boolean
}

/** The team (workspace) the session is in, with the person's role in it. */
export interface AccountTeam {
  readonly id: string
  readonly name: string
  readonly slug: string | null
  readonly role: string
}

/** What `GET {auth}/user` answers: who is signed in, with what roles, in which team. */
export interface AccountState {
  readonly user: AccountPerson
  /** The admin viewing the app as `user`, or `null`. The UI MUST show it with a way out. */
  readonly impersonator: SessionPerson | null
  /** The current team, or `null` (teams off, or none chosen). */
  readonly team: AccountTeam | null
  /** The platform roles (never a team role; that is `team.role`). */
  readonly roles: readonly string[]
}

/**
 * Which sign-in features this app has (`GET {auth}/features`). Booleans only, the same for every
 * caller. A screen hides what is off; it never guesses what is on.
 */
export interface AccountFeatures {
  readonly password: boolean
  readonly emailVerification: boolean
  readonly passwordReset: boolean
  readonly twoFactor: boolean
  readonly passkeys: boolean
  readonly apiTokens: boolean
  readonly browserSessions: boolean
  readonly teams: boolean
}

/** A signed-in browser session as listed in settings. */
export interface BrowserSession {
  /** Opaque handle for revoking it (never the session cookie). */
  readonly handle: string
  /** This browser's own session. */
  readonly current: boolean
  /** A session an administrator opened by impersonating this person. */
  readonly impersonated: boolean
  /** A label auth gives it ("Signed in by an administrator"), or `null`. */
  readonly label: string | null
  /** How it signed in (`password`, `passkey`, …; `unknown` for a newer value). */
  readonly method: string
  readonly createdAt: number
  readonly lastSeenAt: number
  readonly ip: string | null
  readonly userAgent: string | null
}

/** The start of two-factor setup: draw `otpauthUri` as a QR code and show `secret` for typing. */
export interface TwoFactorSetup {
  /** base32, for manual entry. */
  readonly secret: string
  /** `otpauth://totp/...`: draw it as a QR code. */
  readonly otpauthUri: string
}

/** Input of {@link AccountClient.changePassword}. */
export interface PasswordChange {
  /** The current password; leave out for an account that has none yet (passkey-only). */
  readonly current?: string
  readonly password: string
}

/** What {@link createAccountClient} returns. */
export interface AccountClient {
  /** The signed-in person, or `null` when nobody is (401) or the engine has no `/user` (404). */
  state(signal?: AbortSignal): Promise<AccountState | null>
  /** The app's sign-in features, or `null` when auth doesn't report them (404: older auth). */
  features(signal?: AbortSignal): Promise<AccountFeatures | null>
  /** Change the password. Auth ends every other session and token of the account. */
  changePassword(input: PasswordChange): Promise<void>
  /** Send the verification mail again. */
  resendVerification(): Promise<void>
  /** Start two-factor setup (not enforced until confirmed). */
  enableTwoFactor(): Promise<TwoFactorSetup>
  /** Prove the authenticator works; turns two-factor on and returns the recovery codes (once). */
  confirmTwoFactor(code: string): Promise<readonly string[]>
  /** Turn two-factor off (may need a password confirmation). */
  disableTwoFactor(): Promise<void>
  /** Replace every recovery code (may need a password confirmation); returns the new ones. */
  regenerateRecoveryCodes(): Promise<readonly string[]>
  /** The person's active browser sessions, newest first. */
  sessions(signal?: AbortSignal): Promise<readonly BrowserSession[]>
  /** Sign out one other session. */
  revokeSession(handle: string): Promise<void>
  /** Sign out every other session (may need a password confirmation); how many ended. */
  revokeOtherSessions(): Promise<number>
  /**
   * The person's personal access tokens (never their secrets). Creating one is
   * `SessionClient.createApiToken`.
   */
  apiTokens(signal?: AbortSignal): Promise<readonly ApiTokenSummary[]>
  /** Revoke a personal access token. */
  revokeApiToken(id: string): Promise<void>
  /** The person's passkeys (no key material). */
  passkeys(signal?: AbortSignal): Promise<readonly PasskeySummary[]>
  /** Remove a passkey (409 `last_sign_in_method` when it is the only way in). */
  removePasskey(id: string): Promise<void>
}

/** Options for {@link createAccountClient} (the same as the session client's). */
export type AccountClientOptions = AuthTransportOptions

function teamFrom(value: unknown): AccountTeam | null {
  if (!isObject(value)) return null
  const { id, name, slug, role } = value
  if (typeof id !== 'string' || typeof name !== 'string' || typeof role !== 'string') return null
  return { id, name, slug: typeof slug === 'string' ? slug : null, role }
}

function stateFrom(body: unknown): AccountState {
  if (!isObject(body)) throw unexpected('The account response is not an object.')
  const person = personFrom(body['user'])
  const rawAdmin = body['impersonator']
  const impersonator = rawAdmin === null || rawAdmin === undefined ? null : personFrom(rawAdmin)
  // A malformed answer must not hide a running impersonation (or whose account this is): fail.
  if (!person || impersonator === undefined)
    throw unexpected('The account response has no valid people.')
  const raw = body['user'] as Record<string, unknown>
  const user: AccountPerson = {
    ...person,
    ...(typeof raw['emailVerified'] === 'boolean' ? { emailVerified: raw['emailVerified'] } : {}),
    ...(typeof raw['twoFactorEnabled'] === 'boolean'
      ? { twoFactorEnabled: raw['twoFactorEnabled'] }
      : {}),
  }
  const roles = Array.isArray(body['roles'])
    ? body['roles'].filter((r): r is string => typeof r === 'string')
    : []
  return { user, impersonator, team: teamFrom(body['team']), roles }
}

function sessionFrom(value: unknown): BrowserSession | undefined {
  if (!isObject(value)) return undefined
  const { handle, current, impersonated, label, method, createdAt, lastSeenAt, ip, userAgent } =
    value
  if (
    typeof handle !== 'string' ||
    typeof current !== 'boolean' ||
    typeof createdAt !== 'number' ||
    typeof lastSeenAt !== 'number' ||
    !nullableString(ip) ||
    !nullableString(userAgent)
  )
    return undefined
  return {
    handle,
    current,
    impersonated: impersonated === true,
    label: typeof label === 'string' ? label : null,
    method: typeof method === 'string' ? method : 'unknown',
    createdAt,
    lastSeenAt,
    ip,
    userAgent,
  }
}

/** A list answer (a JSON array, or `{ data: [...] }`), each item read by `read`; bad items dropped. */
function listFrom<T>(body: unknown, read: (value: unknown) => T | undefined): readonly T[] {
  const items = Array.isArray(body)
    ? body
    : isObject(body) && Array.isArray(body['data'])
      ? body['data']
      : undefined
  if (!items) throw unexpected('The list response is not a list.')
  return items.map(read).filter((item): item is T => item !== undefined)
}

function codesFrom(body: unknown): readonly string[] {
  const codes = isObject(body) ? body['recoveryCodes'] : undefined
  if (!Array.isArray(codes) || !codes.every((c) => typeof c === 'string'))
    throw unexpected('The response has no recovery codes.')
  return codes
}

/**
 * Create the account client for one API (same options as `createSessionClient`).
 *
 * @example
 * const account = createAccountClient({ apiUrl: '/api' })
 * const me = await account.state() // { user: { name, email, … }, roles, team, impersonator }
 */
export function createAccountClient(options: AccountClientOptions): AccountClient {
  const call = createAuthCall(options)
  const id = (value: string) => encodeURIComponent(value)
  return {
    async state(signal) {
      let body: unknown
      try {
        body = await (await call('GET', '/user', undefined, signal)).json()
      } catch (error) {
        // Signed out, or an identity engine without `/user`: no account to show.
        if (hasStatus(error, 401, 404)) return null
        throw error
      }
      return stateFrom(body)
    },
    async features(signal) {
      let body: unknown
      try {
        body = await (await call('GET', '/features', undefined, signal)).json()
      } catch (error) {
        if (hasStatus(error, 404)) return null
        throw error
      }
      if (!isObject(body)) throw unexpected('The features response is not an object.')
      // Deny by default: anything but a literal `true` is off.
      const on = (key: keyof AccountFeatures) => body[key] === true
      return {
        password: on('password'),
        emailVerification: on('emailVerification'),
        passwordReset: on('passwordReset'),
        twoFactor: on('twoFactor'),
        passkeys: on('passkeys'),
        apiTokens: on('apiTokens'),
        browserSessions: on('browserSessions'),
        teams: on('teams'),
      }
    },
    async changePassword(input) {
      await call('PUT', '/user/password', {
        ...(input.current !== undefined ? { current: input.current } : {}),
        password: input.password,
      })
    },
    async resendVerification() {
      await call('POST', '/email/verification-notification', {})
    },
    async enableTwoFactor() {
      const body: unknown = await (await call('POST', '/user/two-factor-authentication', {})).json()
      const secret = isObject(body) ? body['secret'] : undefined
      const otpauthUri = isObject(body) ? body['otpauthUri'] : undefined
      if (
        typeof secret !== 'string' ||
        typeof otpauthUri !== 'string' ||
        !otpauthUri.startsWith('otpauth://')
      )
        throw unexpected('The two-factor response has no setup key.')
      return { secret, otpauthUri }
    },
    async confirmTwoFactor(code) {
      return codesFrom(
        await (await call('POST', '/user/confirmed-two-factor-authentication', { code })).json(),
      )
    },
    async disableTwoFactor() {
      await call('DELETE', '/user/two-factor-authentication')
    },
    async regenerateRecoveryCodes() {
      return codesFrom(await (await call('POST', '/user/two-factor-recovery-codes', {})).json())
    },
    async sessions(signal) {
      return listFrom(
        await (await call('GET', '/user/sessions', undefined, signal)).json(),
        sessionFrom,
      )
    },
    async revokeSession(handle) {
      await call('DELETE', `/user/sessions/${id(handle)}`)
    },
    async revokeOtherSessions() {
      const body: unknown = await (await call('DELETE', '/user/other-sessions')).json()
      const revoked = isObject(body) ? body['revoked'] : undefined
      return typeof revoked === 'number' ? revoked : 0
    },
    async apiTokens(signal) {
      return listFrom(
        await (await call('GET', '/user/api-tokens', undefined, signal)).json(),
        tokenFrom,
      )
    },
    async revokeApiToken(tokenId) {
      await call('DELETE', `/user/api-tokens/${id(tokenId)}`)
    },
    async passkeys(signal) {
      return listFrom(
        await (await call('GET', '/user/passkeys', undefined, signal)).json(),
        passkeyFrom,
      )
    },
    async removePasskey(passkeyId) {
      await call('DELETE', `/user/passkeys/${id(passkeyId)}`)
    },
  }
}
