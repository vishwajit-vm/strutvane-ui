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
import { useEffect, useRef } from 'react'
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

/** Automatic retries after back-offs in a row before the screen waits for its Retry button. */
export const MAX_BACK_OFF_RETRIES = 5

/** The longest automatic wait between back-off retries (5 minutes). */
export const MAX_BACK_OFF_MS = 300_000

/**
 * The wait before automatic retry number `attempt` (0-based) after a 429 or 503: the server's
 * `Retry-After` (or {@link DEFAULT_RETRY_AFTER_MS}), never less than `floorMs` (a `Retry-After: 0`
 * or a date in the past must not turn into a request loop), doubled for every back-off in a row,
 * at most {@link MAX_BACK_OFF_MS}. `undefined` once {@link MAX_BACK_OFF_RETRIES} are used up.
 *
 * @example
 * backOffWait(0, 0, 10_000) // 10000
 * backOffWait(60_000, 1, 10_000) // 120000
 */
export function backOffWait(
  retryAfterMs: number | undefined,
  attempt: number,
  floorMs: number,
): number | undefined {
  if (attempt >= MAX_BACK_OFF_RETRIES) return undefined
  const base = Math.max(retryAfterMs ?? DEFAULT_RETRY_AFTER_MS, floorMs)
  return Math.min(base * 2 ** attempt, MAX_BACK_OFF_MS)
}

/**
 * After a 429 or 503, ask again once the wait from {@link backOffWait} has passed: once per
 * failure, never while the component is gone, and never while the page is hidden (then it asks
 * when the page shows again). After {@link MAX_BACK_OFF_RETRIES} back-offs in a row it stops; the
 * screen's Retry button asks again. Any other outcome resets the count.
 */
export function useBackOffRetry(
  error: unknown,
  errorAt: number,
  refetch: () => unknown,
  floorMs: number,
): void {
  const problem = problemOf(error)
  const backOff = isBackOff(problem)
  const streak = useRef({ errorAt: 0, count: 0 })
  if (!backOff) streak.current = { errorAt: 0, count: 0 }
  else if (streak.current.errorAt !== errorAt)
    streak.current = { errorAt, count: streak.current.count + 1 }
  const wait = backOff
    ? backOffWait(retryAfterOf(error), streak.current.count - 1, floorMs)
    : undefined
  useEffect(() => {
    if (wait === undefined || errorAt === 0) return
    let pending = false
    const onVisible = () => {
      if (document.visibilityState === 'hidden' || !pending) return
      pending = false
      void refetch()
    }
    const timer = setTimeout(() => {
      if (document.visibilityState === 'hidden') pending = true
      else void refetch()
    }, wait)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [wait, errorAt, refetch])
}

/**
 * Query options every screen request shares: no TanStack retries (the screen client retries reads
 * itself, and 429/503 wait for `Retry-After`) and no refetch on window focus, whatever the app's
 * `QueryClient` defaults are.
 */
export const SCREEN_QUERY_OPTIONS: { readonly retry: false; readonly refetchOnWindowFocus: false } =
  Object.freeze({ retry: false, refetchOnWindowFocus: false })

/** The banner text for a failed screen request (RFC-0016 §3.5 table; never a 5xx `detail`). */
export function useProblemText(): (problem: Problem) => string {
  const { registry, locale } = useStrutvane()
  return (problem) => problemBannerText(problem, registry.messages, locale)
}
