/**
 * Shared behaviour of the admin screens (hub RFC-0016 §3.5–§3.7): query keys, polling intervals,
 * waiting out `Retry-After`, and the problem text a screen shows.
 *
 * Request floods are the risk here (§6.1): polling runs only while the page is visible (TanStack
 * Query pauses `refetchInterval` while the document is hidden), never faster than the type's
 * minimum (10 s for a timeline, 30 s for a grid), and stops after a 429 or 503 until the server's
 * `Retry-After` has passed.
 *
 * @module
 */
import type { Problem } from '@strutvane/framework/contracts'
import { useEffect } from 'react'
import { isApiProblemError, problemBannerText } from '../core/problems.ts'
import { retryAfterOf } from '../core/screen-client.ts'
import { useStrutvane } from './context.ts'

/** Polling minimums, in seconds (RFC-0016 §3.1). */
export const MIN_REFRESH_SECONDS: { readonly timeline: number; readonly grid: number } =
  Object.freeze({ timeline: 10, grid: 30 })

/** Wait used after a 429 or 503 that named no `Retry-After`. */
export const DEFAULT_RETRY_AFTER_MS = 30_000

/**
 * The query key prefix of a screen: actor and tenant first (as the manifest's key), so one
 * person's screen data is never shown to another, and sign-out or a tenant switch (which clear
 * the cache) drop it.
 */
export function screenKey(
  scope: readonly string[],
  screenId: string,
  ...rest: readonly unknown[]
): unknown[] {
  return ['strutvane', 'screen', ...scope, screenId, ...rest]
}

/** The problem of a failed request, or `undefined`. */
export function problemOf(error: unknown): Problem | undefined {
  return isApiProblemError(error) ? error.problem : undefined
}

/** Whether a failure asks to come back later (429, 503). */
export function isBackOff(problem: Problem | undefined): boolean {
  return problem !== undefined && (problem.status === 429 || problem.status === 503)
}

/**
 * The `refetchInterval` of a polled screen query: `seconds` (at least `min`), or `false` when the
 * screen doesn't poll or the last answer asked to back off (then {@link useBackOffRetry} asks
 * again once the wait is over).
 */
export function pollInterval(
  seconds: number | undefined,
  min: number,
): (query: { readonly state: { readonly error: unknown } }) => number | false {
  return (query) => {
    if (seconds === undefined) return false
    if (isBackOff(problemOf(query.state.error))) return false
    return Math.max(seconds, min) * 1000
  }
}

/**
 * After a 429 or 503, ask again once `Retry-After` (or {@link DEFAULT_RETRY_AFTER_MS}) has
 * passed: once per failure, and never while the component is gone.
 */
export function useBackOffRetry(error: unknown, errorAt: number, refetch: () => unknown): void {
  const problem = problemOf(error)
  const backOff = isBackOff(problem)
  const wait = backOff ? (retryAfterOf(error) ?? DEFAULT_RETRY_AFTER_MS) : undefined
  useEffect(() => {
    if (wait === undefined || errorAt === 0) return
    const timer = setTimeout(() => void refetch(), wait)
    return () => clearTimeout(timer)
  }, [wait, errorAt, refetch])
}

/** The banner text for a failed screen request (RFC-0016 §3.5 table; never a 5xx `detail`). */
export function useProblemText(): (problem: Problem) => string {
  const { registry, locale } = useStrutvane()
  return (problem) => problemBannerText(problem, registry.messages, locale)
}
