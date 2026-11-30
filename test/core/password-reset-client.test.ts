/**
 * The session client's password-reset calls, against `@strutvane/auth`'s routes:
 * `POST {auth}/forgot-password` `{ email }` (the same answer for every address) and
 * `POST {auth}/reset-password` `{ token, password }` (204; the token only ever in the body).
 */
import { describe, expect, it } from 'vitest'
import { ApiProblemError, NETWORK_ERROR_CODE } from '../../src/core/problems.ts'
import { createSessionClient } from '../../src/core/session-client.ts'

interface Call {
  readonly method: string
  readonly url: string
  readonly headers: Record<string, string>
  readonly body: string | undefined
  readonly referrerPolicy: string | undefined
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': status >= 400 ? 'application/problem+json' : 'application/json',
      ...headers,
    },
  })

function stub(...responses: Response[]) {
  const calls: Call[] = []
  const fetch: typeof globalThis.fetch = async (input, init) => {
    calls.push({
      method: init?.method ?? 'GET',
      url: String(input),
      headers: { ...(init?.headers as Record<string, string>) },
      body: typeof init?.body === 'string' ? init.body : undefined,
      referrerPolicy: init?.referrerPolicy,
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

const failureOf = async (promise: Promise<unknown>): Promise<ApiProblemError> => {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  )
  if (!(error instanceof ApiProblemError)) throw new Error('expected an ApiProblemError')
  return error
}

describe('requestPasswordReset', () => {
  it('POSTs the address as JSON with the CSRF header', async () => {
    const { calls, client } = stub(json({ status: 'sent' }))
    await expect(client.requestPasswordReset('ada@acme.test')).resolves.toBeUndefined()
    expect(calls).toHaveLength(1)
    expect(calls[0]?.method).toBe('POST')
    expect(calls[0]?.url).toBe('/api/v1/auth/forgot-password')
    expect(calls[0]?.headers['X-XSRF-TOKEN']).toBe('tok')
    expect(calls[0]?.headers['content-type']).toBe('application/json')
    expect(JSON.parse(calls[0]?.body ?? '')).toEqual({ email: 'ada@acme.test' })
  })

  it('resolves the same way whatever the 2xx body says (it carries nothing to show)', async () => {
    const { client } = stub(json({ status: 'sent' }), json({ anything: true }, 202))
    await expect(client.requestPasswordReset('ada@acme.test')).resolves.toBeUndefined()
    await expect(client.requestPasswordReset('nobody@acme.test')).resolves.toBeUndefined()
  })

  it('keeps the server wait on 429', async () => {
    const { client } = stub(
      json({ type: 'about:blank', title: 'x', status: 429, code: 'rate_limited' }, 429, {
        'retry-after': '42',
      }),
    )
    const error = await failureOf(client.requestPasswordReset('ada@acme.test'))
    expect(error.problem.status).toBe(429)
    expect((error.problem as { retryAfter?: number }).retryAfter).toBe(42)
  })

  it('turns a transport failure into the network problem', async () => {
    const client = createSessionClient({
      apiUrl: '/api/v1',
      fetch: async () => {
        throw new TypeError('Failed to fetch')
      },
      xsrf: false,
    })
    const error = await failureOf(client.requestPasswordReset('ada@acme.test'))
    expect(error.problem.code).toBe(NETWORK_ERROR_CODE)
  })
})

describe('resetPassword', () => {
  it('sends the token in the body only, with a referrer policy that hides the page address', async () => {
    const { calls, client } = stub(new Response(null, { status: 204 }))
    await expect(
      client.resetPassword({ token: 'tok_secret-123', password: 'a long new password' }),
    ).resolves.toBeUndefined()
    expect(calls[0]?.method).toBe('POST')
    expect(calls[0]?.url).toBe('/api/v1/auth/reset-password')
    expect(calls[0]?.url).not.toContain('tok_secret')
    expect(calls[0]?.headers['X-XSRF-TOKEN']).toBe('tok')
    expect(calls[0]?.referrerPolicy).toBe('strict-origin')
    expect(JSON.parse(calls[0]?.body ?? '')).toEqual({
      token: 'tok_secret-123',
      password: 'a long new password',
    })
  })

  it('fails with the server problem and its issues', async () => {
    const { client } = stub(
      json(
        {
          type: 'about:blank',
          title: 'Choose a stronger password.',
          status: 422,
          code: 'weak_password',
          issues: [
            {
              path: ['password'],
              field: 'password',
              code: 'too_short',
              message: 'This value is too short.',
            },
          ],
        },
        422,
      ),
    )
    const error = await failureOf(client.resetPassword({ token: 't', password: 'short' }))
    expect(error.problem.code).toBe('weak_password')
    expect(error.problem.issues?.[0]?.code).toBe('too_short')
  })

  it('other calls send no referrer policy of their own', async () => {
    const { calls, client } = stub(json({ status: 'sent' }))
    await client.requestPasswordReset('ada@acme.test')
    expect(calls[0]?.referrerPolicy).toBeUndefined()
  })
})
