/**
 * The one way `core` talks to `@strutvane/auth` over HTTP: a JSON request to `{auth}{path}` with
 * the app's cookies, its extra headers and the CSRF header on unsafe methods, and every non-2xx
 * answer turned into an {@link ApiProblemError} carrying the server's RFC 9457 problem.
 *
 * Shared by the session client (sign-in, sign-out, workspaces) and the account client (profile,
 * password, two-factor, sessions, tokens, passkeys), so both send the same headers, read problems
 * the same way and keep the server's `Retry-After` on a 429. Framework-free, like the rest of
 * `core`.
 *
 * @module
 */
import {
  ApiProblemError,
  INTERNAL_ERROR_CODE,
  networkProblem,
  problemFromResponse,
} from './problems.ts'
import { type XsrfOptions, xsrfHeaders } from './xsrf.ts'

/** Options shared by every client that talks to auth. */
export interface AuthTransportOptions {
  /** API base URL, e.g. `/api` or `https://api.example.com/api`. */
  readonly apiUrl: string
  /** Where auth answers, when not at `{apiUrl}/auth` (e.g. `https://id.example.com/auth`). */
  readonly authUrl?: string
  readonly fetch?: typeof globalThis.fetch
  readonly credentials?: RequestCredentials
  /**
   * Extra headers for every auth request, static or computed per request (an app-wide header such
   * as a tenant hint). They can't override `accept`, `content-type` or the CSRF header.
   */
  readonly headers?: Readonly<Record<string, string>> | (() => Readonly<Record<string, string>>)
  /** The CSRF header on unsafe requests (decision #17). `false` turns it off. */
  readonly xsrf?: XsrfOptions | false
}

/** The HTTP methods auth's routes use. */
export type AuthMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

/** One request to auth; resolves with the 2xx response, rejects with an {@link ApiProblemError}. */
export type AuthCall = (
  method: AuthMethod,
  path: string,
  body?: unknown,
  signal?: AbortSignal,
  referrerPolicy?: ReferrerPolicy,
) => Promise<Response>

/**
 * Build the request function for one auth endpoint.
 *
 * Failure scenarios: the network or CORS fails → `network_error` problem (unless the caller
 * aborted, which rethrows the abort as it came); any non-2xx → the server's problem, sanitised;
 * 429 → the problem also carries `retryAfter` in seconds, so screens can say how long to wait.
 *
 * @example
 * const call = createAuthCall({ apiUrl: '/api' })
 * await call('PUT', '/user/password', { current: 'old', password: 'new one' })
 */
export function createAuthCall(options: AuthTransportOptions): AuthCall {
  const doFetch =
    options.fetch ?? ((...args: Parameters<typeof fetch>) => globalThis.fetch(...args))
  const auth = (options.authUrl ?? `${options.apiUrl.replace(/\/+$/, '')}/auth`).replace(/\/+$/, '')
  const credentials = options.credentials ?? 'same-origin'
  return async (method, path, body, signal, referrerPolicy) => {
    let response: Response
    try {
      response = await doFetch(`${auth}${path}`, {
        method,
        credentials,
        headers: {
          ...(typeof options.headers === 'function' ? options.headers() : options.headers),
          accept: 'application/json, application/problem+json',
          ...xsrfHeaders(method, options.xsrf),
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        ...(signal ? { signal } : {}),
        ...(referrerPolicy ? { referrerPolicy } : {}),
      })
    } catch (cause) {
      if (signal?.aborted) throw cause
      throw new ApiProblemError(networkProblem(), { cause })
    }
    if (!response.ok) {
      const problem = await problemFromResponse(response)
      // Rate limits: keep the server's wait (seconds) so the screen can say how long.
      const retryAfter = Number(response.headers.get('retry-after'))
      throw new ApiProblemError(
        response.status === 429 && Number.isFinite(retryAfter) && retryAfter >= 0
          ? ({ ...problem, retryAfter } as typeof problem)
          : problem,
      )
    }
    return response
  }
}

/** Whether `v` is a plain JSON object (not `null`, not an array). */
export const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/** A 2xx whose body has the wrong shape: the UI cannot name the cause (RFC-0003 §4 row 16). */
export function unexpected(detail: string): ApiProblemError {
  return new ApiProblemError({
    type: 'about:blank',
    title: 'Unexpected response',
    status: 500,
    code: INTERNAL_ERROR_CODE,
    detail,
  })
}

/** Whether `error` is a problem with one of `statuses`. */
export const hasStatus = (error: unknown, ...statuses: readonly number[]): boolean =>
  error instanceof ApiProblemError && statuses.includes(error.problem.status)

/** `null` or a number (auth's optional timestamps). */
export const nullableNumber = (v: unknown): v is number | null =>
  v === null || typeof v === 'number'

/** `null` or a string. */
export const nullableString = (v: unknown): v is string | null =>
  v === null || typeof v === 'string'
