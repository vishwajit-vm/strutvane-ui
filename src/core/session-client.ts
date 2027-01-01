/**
 * The session client: sign-in, sign-out, the current actor and tenant switching, against the auth
 * endpoints a Strutvane API serves under its base path (`/api/auth/*`, `@strutvane/auth`), or
 * at `authUrl` when auth answers elsewhere. Also the account calls the UI drives itself: leaving an
 * impersonation, confirming an email address from its link, asking for a password-reset link and
 * setting a new password with it, confirming the password (step-up), creating a personal access
 * token and registering a passkey. A sign-in that needs a second factor (the account has two-factor
 * authentication on) is finished with {@link SessionClient.twoFactorChallenge}.
 *
 * Framework-free, like the rest of `core`. Every failure is an {@link ApiProblemError} carrying the
 * server's RFC 9457 problem (401 wrong password, 429 with `Retry-After`, 403 cross-site…), so the
 * screens render the same messages as every other request. Cookies are the session: requests use
 * `credentials: 'same-origin'` by default (`include` for a UI served from another origin).
 *
 * @module
 */
import type { Actor } from '@strutvane/framework/contracts'
import { passkeyFrom, personFrom, tokenFrom } from './auth-shapes.ts'
import {
  type AuthTransportOptions,
  createAuthCall,
  hasStatus,
  isObject,
  unexpected,
} from './auth-transport.ts'
import { ApiProblemError } from './problems.ts'

/** The signed-in actor as the API reports it (`GET /auth/me`). */
export type SessionActor = Pick<Actor, 'id' | 'type' | 'roles'> & { readonly tenantId?: string }

/** A tenant (workspace) the signed-in user belongs to. */
export interface SessionTenant {
  readonly tenantId: string
  readonly name: string
  readonly slug: string
  readonly roles: readonly string[]
}

/** A person as the auth engine reports them (`GET {auth}/user`). */
export interface SessionPerson {
  readonly id: string
  readonly name: string
  readonly email: string
}

/**
 * A running impersonation: an admin (`impersonator`) is viewing the app as `user`. The UI shows it
 * for as long as it lasts, with a way to leave (`@strutvane/auth` impersonation rules).
 */
export interface SessionImpersonation {
  readonly user: SessionPerson
  readonly impersonator: SessionPerson
}

/** The signed parts of an email-verification link (`/email/verify/:id/:hash?expires&signature`). */
export interface EmailVerificationLink {
  readonly id: string
  readonly hash: string
  readonly expires: string
  readonly signature: string
}

/**
 * What confirming an email address answers. `set-password`: the account's earlier password was
 * removed (the address was proven from another browser), so the owner chooses a new one with
 * `token` (`/reset-password/:token`).
 */
export type EmailVerificationResult =
  { readonly status: 'verified' } | { readonly status: 'set-password'; readonly token: string }

/**
 * Input of {@link SessionClient.twoFactorChallenge}: exactly one of a code from the authenticator
 * app (TOTP) or one of the account's single-use recovery codes, as `@strutvane/auth`'s
 * `POST {auth}/two-factor-challenge` takes them.
 */
export type TwoFactorChallengeInput = { readonly code: string } | { readonly recoveryCode: string }

/** Input of {@link SessionClient.resetPassword}: the mailed link's token and the new password. */
export interface PasswordResetInput {
  readonly token: string
  readonly password: string
}

/** A personal access token as listed (never its secret). */
export interface ApiTokenSummary {
  readonly id: string
  readonly name: string
  readonly abilities: readonly string[]
  readonly createdAt: number
  readonly lastUsedAt: number | null
  readonly expiresAt: number | null
}

/** Input of {@link SessionClient.createApiToken}. */
export interface NewApiToken {
  readonly name: string
  readonly abilities?: readonly string[]
  readonly expiresInDays?: number
}

/** A new personal access token: `plainText` is shown once and never again. */
export interface CreatedApiToken {
  readonly plainText: string
  readonly token: ApiTokenSummary
}

/** A passkey as listed (no key material). */
export interface PasskeySummary {
  readonly id: string
  readonly name: string
  readonly createdAt: number
  readonly lastUsedAt: number | null
  readonly backedUp: boolean
}

/**
 * Options for {@link createSessionClient}: where auth answers and how to reach it (the same options
 * the account client takes).
 */
export type SessionClientOptions = AuthTransportOptions

/** What {@link createSessionClient} returns. */
export interface SessionClient {
  /** The current actor, or `null` when nobody is signed in (401). */
  me(signal?: AbortSignal): Promise<SessionActor | null>
  /**
   * Sign in with email and password (`POST {auth}/sign-in`). A wrong email or password fails with
   * 401 `invalid_credentials`. When the account has two-factor authentication on, the right
   * password fails with 401 `two_factor_required` instead: auth has then parked the browser in a
   * pending sign-in (a cookie), which {@link SessionClient.twoFactorChallenge} completes.
   */
  signIn(email: string, password: string): Promise<SessionActor>
  /**
   * Finish a sign-in that answered `two_factor_required`: send the authenticator code or a recovery
   * code (`POST {auth}/two-factor-challenge`), then read the signed-in actor (`GET {auth}/me`).
   * Fails with 422 `invalid_code` for a wrong or expired code (or `validation_failed` for an empty
   * one), 429 with `retryAfter` when the account's attempts are used up, 401 `unauthenticated`
   * when no sign-in is pending any more (it expired, or the browser lost its cookie), and 404 when
   * the app has two-factor authentication switched off.
   *
   * Optional on the interface so a custom client written before it existed still type-checks;
   * {@link createSessionClient} always implements it.
   */
  twoFactorChallenge?(input: TwoFactorChallengeInput): Promise<SessionActor>
  signOut(): Promise<void>
  tenants(signal?: AbortSignal): Promise<readonly SessionTenant[]>
  switchTenant(tenantId: string): Promise<SessionActor>
  /**
   * The running impersonation (`GET {auth}/user`), or `null` when there is none, nobody is signed
   * in (401) or the API has no such endpoint (404: another identity engine).
   */
  impersonation(signal?: AbortSignal): Promise<SessionImpersonation | null>
  /**
   * Leave an impersonation (`DELETE {auth}/impersonate`). The server ends the impersonation session
   * and SIGNS OUT (204): no session of the admin is ever made from it, the admin signs in again.
   * When the impersonation is already gone (401/404), a sign-out makes sure no session stays.
   */
  leaveImpersonation(): Promise<void>
  /**
   * Confirm an email address from its link, with a POST: opening the link must only show a page,
   * because mail scanners fetch every link in a mail. Fails with the server's 403
   * `invalid_signature` or `signature_expired`.
   */
  verifyEmail(link: EmailVerificationLink): Promise<EmailVerificationResult>
  /**
   * Ask for a password-reset link (`POST {auth}/forgot-password`). Auth answers the same for a
   * known and an unknown address (and mails only a known one), so this resolves the same either
   * way and returns nothing: the UI must not be able to tell the two apart. Fails with 422
   * `validation_failed` for a malformed address and 429 (with `retryAfter`) when rate-limited;
   * 404 means password reset is switched off.
   */
  requestPasswordReset(email: string): Promise<void>
  /**
   * Set a new password with the token from the mailed link (`POST {auth}/reset-password`, the
   * token in the JSON body). On success auth signs the account out everywhere (204). Fails with 422
   * `invalid_token` (wrong, used or expired link), 422 `weak_password` / `validation_failed` with
   * `issues` on `password`, 429 with `retryAfter`, or 404 when password reset is switched off.
   *
   * Sent with `referrerPolicy: 'strict-origin'`: the page's own address holds the token
   * (`/reset-password/:token`), and a full `Referer` would copy it into the API's access logs.
   */
  resetPassword(input: PasswordResetInput): Promise<void>
  /**
   * Confirm the signed-in user's password (`POST {auth}/user/confirm-password`), which opens the
   * step-up window for sensitive actions. A wrong password fails with 422 `invalid_credentials`.
   */
  confirmPassword(password: string): Promise<void>
  /** Create a personal access token. May fail with 423 `password_confirmation_required`. */
  createApiToken(input: NewApiToken): Promise<CreatedApiToken>
  /**
   * Options for `navigator.credentials.create()` (JSON form). May fail with 423
   * `password_confirmation_required`.
   */
  passkeyRegistrationOptions(): Promise<Readonly<Record<string, unknown>>>
  /**
   * Save a passkey from the browser's registration answer (JSON form). May fail with 423
   * `password_confirmation_required`.
   */
  registerPasskey(input: {
    readonly response: unknown
    readonly name?: string
  }): Promise<PasskeySummary>
}

function actorFrom(body: unknown): SessionActor {
  const actor = isObject(body) ? body['actor'] : undefined
  if (!isObject(actor) || typeof actor['id'] !== 'string' || !Array.isArray(actor['roles'])) {
    throw unexpected('The session response has no actor.')
  }
  return {
    id: actor['id'],
    type: (actor['type'] as Actor['type']) ?? 'user',
    roles: actor['roles'].filter((r): r is string => typeof r === 'string'),
    ...(typeof actor['tenantId'] === 'string' ? { tenantId: actor['tenantId'] } : {}),
  }
}

/** Create a session client for one API. */
export function createSessionClient(options: SessionClientOptions): SessionClient {
  const call = createAuthCall(options)

  const signOut = async (): Promise<void> => {
    try {
      await call('POST', '/sign-out', {})
    } catch (error) {
      // Already signed out (expired session): the goal is reached.
      if (!hasStatus(error, 401)) throw error
    }
  }

  return {
    async me(signal) {
      try {
        return actorFrom(await (await call('GET', '/me', undefined, signal)).json())
      } catch (error) {
        if (error instanceof ApiProblemError && error.problem.status === 401) return null
        throw error
      }
    },
    async signIn(email, password) {
      return actorFrom(await (await call('POST', '/sign-in', { email, password })).json())
    },
    async twoFactorChallenge(input) {
      // Only the one field auth expects: it refuses a body with both (or neither) as invalid.
      const body = 'code' in input ? { code: input.code } : { recoveryCode: input.recoveryCode }
      const answer: unknown = await (await call('POST', '/two-factor-challenge', body)).json()
      // The engine route answers `{ status: 'signed-in' }` and sets the session cookie; it has no
      // actor in it, so ask who is signed in the same way the app does on start.
      if (!isObject(answer) || answer['status'] !== 'signed-in')
        throw unexpected('The two-factor response did not sign in.')
      return actorFrom(await (await call('GET', '/me')).json())
    },
    signOut,
    async tenants(signal) {
      const body: unknown = await (await call('GET', '/tenants', undefined, signal)).json()
      const data = isObject(body) && Array.isArray(body['data']) ? body['data'] : []
      return data.filter(
        (t): t is SessionTenant =>
          isObject(t) && typeof t['tenantId'] === 'string' && typeof t['name'] === 'string',
      )
    },
    async switchTenant(tenantId) {
      return actorFrom(await (await call('POST', '/switch-tenant', { tenantId })).json())
    },
    async impersonation(signal) {
      let body: unknown
      try {
        body = await (await call('GET', '/user', undefined, signal)).json()
      } catch (error) {
        // Signed out, or an identity engine without `/user`: nobody is being impersonated.
        if (hasStatus(error, 401, 404)) return null
        throw error
      }
      if (!isObject(body) || body['impersonator'] === null || body['impersonator'] === undefined)
        return null
      const user = personFrom(body['user'])
      const impersonator = personFrom(body['impersonator'])
      // A malformed answer must not hide a running impersonation silently: fail instead.
      if (!user || !impersonator) throw unexpected('The account response has no valid people.')
      return { user, impersonator }
    },
    async leaveImpersonation() {
      try {
        await call('DELETE', '/impersonate')
      } catch (error) {
        // 404: no impersonation on this cookie (it expired, or a re-check ended it); 401: no
        // session at all. Either way, make sure no session is left before reporting "left".
        if (!hasStatus(error, 401, 404)) throw error
        await signOut()
      }
    },
    async verifyEmail(link) {
      const query = new URLSearchParams({ expires: link.expires, signature: link.signature })
      const path = `/email/verify/${encodeURIComponent(link.id)}/${encodeURIComponent(link.hash)}?${query.toString()}`
      const body: unknown = await (await call('POST', path, {})).json()
      if (isObject(body) && body['status'] === 'verified') return { status: 'verified' }
      if (isObject(body) && body['status'] === 'set-password' && typeof body['token'] === 'string')
        return { status: 'set-password', token: body['token'] }
      throw unexpected('The verification response has no status.')
    },
    async requestPasswordReset(email) {
      // The body is deliberately not read: it carries nothing the screen may show, and a screen
      // that branched on it could end up telling a known address from an unknown one.
      await call('POST', '/forgot-password', { email })
    },
    async resetPassword(input) {
      await call(
        'POST',
        '/reset-password',
        { token: input.token, password: input.password },
        undefined,
        'strict-origin',
      )
    },
    async confirmPassword(password) {
      await call('POST', '/user/confirm-password', { password })
    },
    async createApiToken(input) {
      const response = await call('POST', '/user/api-tokens', {
        name: input.name,
        ...(input.abilities !== undefined ? { abilities: input.abilities } : {}),
        ...(input.expiresInDays !== undefined ? { expiresInDays: input.expiresInDays } : {}),
      })
      const body: unknown = await response.json()
      const token = isObject(body) ? tokenFrom(body['token']) : undefined
      const plainText = isObject(body) ? body['plainText'] : undefined
      if (typeof plainText !== 'string' || !token)
        throw unexpected('The token response has no token.')
      return { plainText, token }
    },
    async passkeyRegistrationOptions() {
      const body: unknown = await (await call('POST', '/user/passkeys/options', {})).json()
      if (!isObject(body)) throw unexpected('The passkey options are not an object.')
      return body
    },
    async registerPasskey(input) {
      const response = await call('POST', '/user/passkeys', {
        response: input.response,
        ...(input.name !== undefined ? { name: input.name } : {}),
      })
      const passkey = passkeyFrom(await response.json())
      if (!passkey) throw unexpected('The passkey response has no passkey.')
      return passkey
    },
  }
}
