/**
 * Holds every `setTimeout` of one exact delay until the test releases it, so a "not yet" check
 * (a 429's `Retry-After` has not passed) never races the wall clock.
 *
 * Why: a real 1-second wait plus a sleep before the assertion fails on a loaded machine, where the
 * gap between the 429 and the check can itself pass a second. Fake timers would also stop the
 * Testing Library polling and React's scheduler, so only the delay under test is held; every other
 * timer runs for real. Pick a delay no other timer in the test uses (for example 7 000 ms, a
 * `Retry-After: 7`; the polling and `waitFor` timeouts use 50 to 3 000 ms).
 *
 * @example
 * const timers = holdTimers(7000)
 * // … trigger the 429 …
 * expect(timers.pending()).toBe(2) // the reload and the Try again gate, both scheduled
 * await act(async () => timers.release())
 * timers.restore()
 */
import { vi } from 'vitest'

export interface HeldTimers {
  /** How many held callbacks are waiting (cleared ones are not counted). */
  pending(): number
  /** Run every waiting callback once, as if the delay had passed. */
  release(): void
  /** Put the real `setTimeout` / `clearTimeout` back. */
  restore(): void
}

export function holdTimers(delay: number): HeldTimers {
  const realSet = globalThis.setTimeout
  const realClear = globalThis.clearTimeout
  const held = new Map<unknown, () => void>()

  const fakeSet = (handler: unknown, ms?: number, ...args: unknown[]): unknown => {
    if (ms === delay && typeof handler === 'function') {
      // A real, harmless handle, so callers can still pass it to clearTimeout.
      const handle = realSet(() => undefined, 0)
      held.set(handle, () => handler(...args))
      return handle
    }
    return Reflect.apply(realSet, globalThis, [handler, ms, ...args])
  }
  const fakeClear = (handle: unknown): void => {
    held.delete(handle)
    Reflect.apply(realClear, globalThis, [handle])
  }
  const setSpy = vi
    .spyOn(globalThis, 'setTimeout')
    .mockImplementation(fakeSet as unknown as typeof setTimeout)
  const clearSpy = vi
    .spyOn(globalThis, 'clearTimeout')
    .mockImplementation(fakeClear as unknown as typeof clearTimeout)

  return {
    pending: () => held.size,
    release: () => {
      const callbacks = [...held.values()]
      held.clear()
      for (const callback of callbacks) callback()
    },
    restore: () => {
      setSpy.mockRestore()
      clearSpy.mockRestore()
    },
  }
}
