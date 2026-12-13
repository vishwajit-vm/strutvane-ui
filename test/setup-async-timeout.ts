/**
 * Test setup: how long `waitFor` / `findBy*` wait for the UI before giving up.
 *
 * Why: Testing Library's default is 1 s. Screens load data asynchronously (a relation picker's
 * options, a list page), and on a loaded machine (the 3× gate next to other jobs) rendering plus a
 * fetch can take longer than that, so a correct screen failed with "Unable to find role=option".
 * `waitFor` returns as soon as its check passes, so a longer budget costs nothing on a passing
 * test; it only delays how soon a real failure is reported. Tests that prove something does *not*
 * happen sleep and assert, and never rely on `waitFor` timing out.
 *
 * Configured on `@testing-library/dom`, which `@testing-library/react` shares, so it applies to
 * both. Loaded for every test file (also `node` ones, where it is a harmless setting).
 */
import { configure } from '@testing-library/dom'

/** The budget for `waitFor` / `findBy*`, in milliseconds. */
export const ASYNC_UTIL_TIMEOUT_MS = 5_000

configure({ asyncUtilTimeout: ASYNC_UTIL_TIMEOUT_MS })
