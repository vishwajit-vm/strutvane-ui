/**
 * The session client's account calls, against the routes of `@strutvane/auth` (hardening-2):
 * leaving an impersonation signs out (204), the verification link is confirmed by a POST, and
 * sensitive actions may answer 423 `password_confirmation_required`, which the step-up helper turns
 * into one password prompt and one retry.
 */
import { describe, expect, it, vi } from 'vitest'
import { ApiProblemError, INTERNAL_ERROR_CODE } from '../../src/core/problems.ts'
import { createSessionClient } from '../../src/core/session-client.ts'
import {
  isPasswordConfirmationCancelled,
  needsPasswordConfirmation,
  PASSWORD_CONFIRMATION_REQUIRED_CODE,
  PasswordConfirmationCancelledError,
  withPasswordConfirmation,
} from '../../src/index.ts'

interface Call {
  readonly method: string
  readonly url: string
  readonly headers: Record<string, string>
  readonly body: string | undefined
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': status >= 400 ? 'application/problem+json' : 'application/json' },
  })
const problem = (status: number, code: string) =>
  json({ type: 'about:blank', title: code, status, code }, status)

/** A fetch that answers from a queue and records every request. */
function stub(...responses: Response[]) {
  const calls: Call[] = []
  const fetch: typeof globalThis.fetch = async (input, init) => {
    calls.push({
      method: init?.method ?? 'GET',
      url: String(input),
      headers: { ...(init?.headers as Record<string, string>) },
      body: typeof init?.body === 'string' ? init.body : undefined,
    })
    const next = responses.shift()
    if (!next) throw new Error(`no response queued for ${String(input)}`)
    return next
  }
  const client = createSessionClient({
    apiUrl: '/api/v1',
    fetch,
    xsrf: { readCookies: () => 'XSRF-TOKEN=tok' },
  })
  return { calls, client }
}

const ada = { id: 'admin-1', name: 'Ada', email: 'ada@acme.test' }
const bob = { id: 'user-2', name: 'Bob', email: 'bob@acme.test' }

describe('impersonation', () => {
  it('reads the running impersonation from GET {auth}/user', async () => {
    const { calls, client } = stub(json({ user: bob, impersonator: ada, roles: [] }))
    expect(await client.impersonation()).toEqual({ user: bob, impersonator: ada })
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual(['GET /api/v1/auth/user'])
  })

  it('no impersonator, signed out (401), or no such endpoint (404) → null', async () => {
    const { client } = stub(
      json({ user: bob, impersonator: null }),
      json({ user: bob }),
      json([]),
      problem(401, 'unauthenticated'),
      problem(404, 'not_found'),
    )
    for (let i = 0; i < 5; i++) expect(await client.impersonation()).toBeNull()
  })

  it('a server error or a malformed impersonation fails instead of hiding the banner', async () => {
    const { client } = stub(
      problem(503, 'service_unavailable'),
      json({ user: bob, impersonator: { id: 'admin-1' } }),
    )
    await expect(client.impersonation()).rejects.toMatchObject({ problem: { status: 503 } })
    await expect(client.impersonation()).rejects.toMatchObject({
      problem: { code: INTERNAL_ERROR_CODE },
    })
  })

  it('leaving is a DELETE with the CSRF header; 204 is the end (no sign-in as the admin)', async () => {
    const { calls, client } = stub(new Response(null, { status: 204 }))
    await client.leaveImpersonation()
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual(['DELETE /api/v1/auth/impersonate'])
    expect(calls[0]?.headers['X-XSRF-TOKEN']).toBe('tok')
  })

  it.each([
    [404, 'not_found'],
    [401, 'unauthenticated'],
  ])(
    'an impersonation already gone (%i) still ends with a confirmed sign-out',
    async (status, code) => {
      const { calls, client } = stub(problem(status, code), problem(401, 'unauthenticated'))
      await client.leaveImpersonation()
      expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
        'DELETE /api/v1/auth/impersonate',
        'POST /api/v1/auth/sign-out',
      ])
    },
  )

  it('a leave the server did not confirm (5xx, offline) fails, with no sign-out attempted', async () => {
    const { calls, client } = stub(problem(503, 'service_unavailable'))
    await expect(client.leaveImpersonation()).rejects.toBeInstanceOf(ApiProblemError)
    expect(calls).toHaveLength(1)
    const offline = createSessionClient({
      apiUrl: '/api/v1',
      fetch: async () => {
        throw new TypeError('Failed to fetch')
      },
    })
    await expect(offline.leaveImpersonation()).rejects.toMatchObject({
      problem: { code: 'network_error' },
    })
  })
})

describe('email verification', () => {
  const link = { id: 'u 1', hash: 'a/b', expires: '1790000000', signature: 's+ig=' }

  it('POSTs the signed link (encoded) with the CSRF header and a JSON answer', async () => {
    const { calls, client } = stub(json({ status: 'verified' }))
    expect(await client.verifyEmail(link)).toEqual({ status: 'verified' })
    const call = calls[0]
    expect(call?.method).toBe('POST')
    expect(call?.url).toBe(
      '/api/v1/auth/email/verify/u%201/a%2Fb?expires=1790000000&signature=s%2Big%3D',
    )
    expect(call?.headers['X-XSRF-TOKEN']).toBe('tok')
    expect(call?.headers['accept']).toContain('application/json')
    expect(call?.body).toBe('{}')
  })

  it('set-password carries the token; failures are the server problem; a bad body is internal', async () => {
    const { client } = stub(
      json({ status: 'set-password', token: 'reset-token' }),
      problem(403, 'signature_expired'),
      json({ status: 'maybe' }),
      json({ status: 'set-password' }),
    )
    expect(await client.verifyEmail(link)).toEqual({ status: 'set-password', token: 'reset-token' })
    await expect(client.verifyEmail(link)).rejects.toMatchObject({
      problem: { status: 403, code: 'signature_expired' },
    })
    for (let i = 0; i < 2; i++)
      await expect(client.verifyEmail(link)).rejects.toMatchObject({
        problem: { code: INTERNAL_ERROR_CODE },
      })
  })
})

describe('password confirmation, tokens and passkeys', () => {
  const token = {
    id: 't1',
    name: 'CI',
    abilities: ['post.view', 7],
    createdAt: 1,
    lastUsedAt: null,
    expiresAt: 99,
  }
  const passkey = { id: 'p1', name: 'Laptop', createdAt: 1, lastUsedAt: null, backedUp: true }

  it('confirmPassword POSTs the password; a wrong one is 422 invalid_credentials', async () => {
    const { calls, client } = stub(
      new Response(null, { status: 204 }),
      problem(422, 'invalid_credentials'),
    )
    await client.confirmPassword('secret')
    expect(calls[0]?.url).toBe('/api/v1/auth/user/confirm-password')
    expect(calls[0]?.body).toBe('{"password":"secret"}')
    expect(calls[0]?.headers['X-XSRF-TOKEN']).toBe('tok')
    await expect(client.confirmPassword('nope')).rejects.toMatchObject({
      problem: { code: 'invalid_credentials' },
    })
  })

  it('createApiToken sends only what was given and returns the plain text once', async () => {
    const { calls, client } = stub(
      json({ plainText: '1|secret', token }),
      json({ plainText: '2|secret', token }),
      json({ plainText: 3, token }),
      json({ plainText: 'x', token: { id: 't' } }),
      problem(423, PASSWORD_CONFIRMATION_REQUIRED_CODE),
    )
    const created = await client.createApiToken({ name: 'CI' })
    expect(created).toEqual({
      plainText: '1|secret',
      token: { ...token, abilities: ['post.view'] },
    })
    await client.createApiToken({ name: 'CI', abilities: ['post.view'], expiresInDays: 30 })
    expect(calls.map((c) => c.body)).toEqual([
      '{"name":"CI"}',
      '{"name":"CI","abilities":["post.view"],"expiresInDays":30}',
    ])
    expect(calls[0]?.url).toBe('/api/v1/auth/user/api-tokens')
    for (let i = 0; i < 2; i++)
      await expect(client.createApiToken({ name: 'CI' })).rejects.toMatchObject({
        problem: { code: INTERNAL_ERROR_CODE },
      })
    const refused = await client.createApiToken({ name: 'CI' }).catch((e: unknown) => e)
    expect(needsPasswordConfirmation(refused)).toBe(true)
  })

  it('passkey registration: options, then the browser answer', async () => {
    const { calls, client } = stub(
      json({ challenge: 'c', rp: { id: 'acme.test' } }),
      json(passkey),
      json(['not', 'options']),
      json({ id: 'p1' }),
    )
    expect(await client.passkeyRegistrationOptions()).toEqual({
      challenge: 'c',
      rp: { id: 'acme.test' },
    })
    expect(await client.registerPasskey({ response: { id: 'cred' }, name: 'Laptop' })).toEqual(
      passkey,
    )
    expect(calls.map((c) => `${c.method} ${c.url} ${c.body ?? ''}`)).toEqual([
      'POST /api/v1/auth/user/passkeys/options {}',
      'POST /api/v1/auth/user/passkeys {"response":{"id":"cred"},"name":"Laptop"}',
    ])
    await expect(client.passkeyRegistrationOptions()).rejects.toMatchObject({
      problem: { code: INTERNAL_ERROR_CODE },
    })
    await expect(client.registerPasskey({ response: {} })).rejects.toMatchObject({
      problem: { code: INTERNAL_ERROR_CODE },
    })
  })
})

describe('withPasswordConfirmation', () => {
  const required = () =>
    new ApiProblemError({
      type: 'about:blank',
      title: 'Confirm your password to continue.',
      status: 423,
      code: PASSWORD_CONFIRMATION_REQUIRED_CODE,
    })

  it('an action that needs nothing runs once and never asks', async () => {
    const confirm = vi.fn(async () => true)
    expect(await withPasswordConfirmation(async () => 'ok', confirm)).toBe('ok')
    expect(confirm).not.toHaveBeenCalled()
  })

  it('asks once, then retries the action exactly once', async () => {
    let attempts = 0
    const confirm = vi.fn(async () => true)
    const action = async () => {
      attempts++
      if (attempts === 1) throw required()
      return 'created'
    }
    expect(await withPasswordConfirmation(action, confirm)).toBe('created')
    expect([attempts, confirm.mock.calls.length]).toEqual([2, 1])
  })

  it('a second refusal after confirming is returned as it came (no prompt loop)', async () => {
    let attempts = 0
    const confirm = vi.fn(async () => true)
    const error = await withPasswordConfirmation(async () => {
      attempts++
      throw required()
    }, confirm).catch((e: unknown) => e)
    expect(needsPasswordConfirmation(error)).toBe(true)
    expect([attempts, confirm.mock.calls.length]).toEqual([2, 1])
  })

  it('cancelling rejects with PasswordConfirmationCancelledError and never retries', async () => {
    let attempts = 0
    const error = await withPasswordConfirmation(
      async () => {
        attempts++
        throw required()
      },
      async () => false,
    ).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(PasswordConfirmationCancelledError)
    expect(isPasswordConfirmationCancelled(error)).toBe(true)
    expect(attempts).toBe(1)
  })

  it('any other failure passes straight through without asking', async () => {
    const confirm = vi.fn(async () => true)
    const forbidden = new ApiProblemError({
      type: 'about:blank',
      title: 'Forbidden',
      status: 403,
      code: 'forbidden',
    })
    await expect(
      withPasswordConfirmation(async () => Promise.reject(forbidden), confirm),
    ).rejects.toBe(forbidden)
    await expect(
      withPasswordConfirmation(async () => Promise.reject(new Error('boom')), confirm),
    ).rejects.toThrow('boom')
    expect(confirm).not.toHaveBeenCalled()
    expect(needsPasswordConfirmation(new Error('x'))).toBe(false)
    expect(isPasswordConfirmationCancelled(new Error('x'))).toBe(false)
  })
})
