/**
 * Proves the async-wait budget from `setup-async-timeout.ts` is in force for every test file, so
 * a slow but correct screen is not reported as missing (the load-induced "Unable to find
 * role=option" failures of the 0.5 release gate).
 */
import { getConfig } from '@testing-library/dom'
import { describe, expect, it } from 'vitest'
import { ASYNC_UTIL_TIMEOUT_MS } from './setup-async-timeout.ts'

describe('test setup: async wait budget', () => {
  it('waitFor / findBy* wait up to 5 s, not the 1 s default', () => {
    expect(ASYNC_UTIL_TIMEOUT_MS).toBe(5_000)
    expect(getConfig().asyncUtilTimeout).toBe(ASYNC_UTIL_TIMEOUT_MS)
  })
})
