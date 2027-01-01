// The account client against @strutvane/auth 0.5.9's real routes and answer shapes
// (src/engine/http/routes.ts, src/provider.ts, src/features-report.ts): the path, method and body
// of every call, how each answer is read, and how failures come back (stable codes, 404 = off).
import { describe, expect, it } from 'vitest'
import { createAccountClient } from '../../src/core/account-client.ts'
import { ApiProblemError } from '../../src/core/problems.ts'

interface Seen {
  readonly method: string
  readonly url: string
  readonly headers: Record<string, string>
  readonly body: unknown
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: {
      'content-type': status >= 400 ? 'application/problem+json' : 'application/json',
      ...headers,
    },
  })
const problem = (status: number, code: string, extra: Record<string, unknown> = {}) =>
  json({ type: 'about:blank', title: code, status, code, ...extra }, status)

function client(answer: (seen: Seen) => Response) {
  const seen: Seen[] = []
  const account = createAccountClient({
    apiUrl: '/api',
    xsrf: { readCookies: () => 'XSRF-TOKEN=tok' },
    fetch: async (input, init) => {
      const entry: Seen = {
        method: init?.method ?? 'GET',
        url: String(input),
        headers: { ...(init?.headers as Record<string, string>) },
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      }
      seen.push(entry)
      return answer(entry)
    },
  })
  return { account, seen }
}

const USER = { id: 'u1', name: 'Ada Lovelace', email: 'ada@acme.test' }
const STATE = {
  user: { ...USER, emailVerified: true, twoFactorEnabled: false },
  session: { method: 'password', createdAt: 1, passwordConfirmedAt: null },
  impersonator: null,
  team: { id: 't1', name: 'North', slug: 'north', role: 'owner' },
  roles: ['admin'],
}

describe('state(): GET {auth}/user', () => {
  it('reads the person, the platform roles, the current team and the impersonator', async () => {
    const { account, seen } = client(() => json(STATE))
    await expect(account.state()).resolves.toEqual({
      user: { ...USER, emailVerified: true, twoFactorEnabled: false },
      impersonator: null,
      team: { id: 't1', name: 'North', slug: 'north', role: 'owner' },
      roles: ['admin'],
    })
    expect(seen[0]).toMatchObject({ method: 'GET', url: '/api/auth/user' })
  })

  it('is null when signed out (401) or when the engine has no /user (404)', async () => {
    for (const status of [401, 404]) {
      const { account } = client(() =>
        problem(status, status === 401 ? 'unauthenticated' : 'not_found'),
      )
      await expect(account.state()).resolves.toBeNull()
    }
  })

  it('leaves out what the engine does not say (no booleans, no team, no roles)', async () => {
    const { account } = client(() => json({ user: USER, impersonator: null }))
    await expect(account.state()).resolves.toEqual({
      user: USER,
      impersonator: null,
      team: null,
      roles: [],
    })
  })

  it('refuses a malformed answer instead of hiding a running impersonation', async () => {
    for (const body of [
      { user: USER, impersonator: { id: 'a1' } },
      { user: { id: 'u1' }, impersonator: null },
      ['not', 'an', 'object'],
    ]) {
      const { account } = client(() => json(body))
      await expect(account.state()).rejects.toMatchObject({ problem: { code: 'internal_error' } })
    }
  })

  it('other failures keep their problem (5xx, network)', async () => {
    const { account } = client(() => problem(503, 'service_unavailable'))
    await expect(account.state()).rejects.toBeInstanceOf(ApiProblemError)
  })
})

describe('features(): GET {auth}/features', () => {
  it('reads the booleans; anything but a literal true is off (deny by default)', async () => {
    const { account, seen } = client(() =>
      json({
        screens: true,
        password: true,
        emailLink: false,
        registration: false,
        emailVerification: 'yes',
        passwordReset: true,
        twoFactor: true,
        passkeys: 1,
        apiTokens: true,
        browserSessions: true,
        teams: false,
        recoveryHint: null,
      }),
    )
    await expect(account.features()).resolves.toEqual({
      password: true,
      emailVerification: false,
      passwordReset: true,
      twoFactor: true,
      passkeys: false,
      apiTokens: true,
      browserSessions: true,
      teams: false,
    })
    expect(seen[0]?.url).toBe('/api/auth/features')
  })

  it('is null for an auth that does not report features (404)', async () => {
    const { account } = client(() => problem(404, 'not_found'))
    await expect(account.features()).resolves.toBeNull()
  })
})

describe('changes send the route, method, body and CSRF header auth expects', () => {
  const cases: readonly {
    readonly name: string
    readonly run: (a: ReturnType<typeof createAccountClient>) => Promise<unknown>
    readonly answer: Response
    readonly method: string
    readonly path: string
    readonly body?: unknown
    readonly result?: unknown
  }[] = [
    {
      name: 'changePassword',
      run: (a) => a.changePassword({ current: 'old one', password: 'new one!' }),
      answer: json(undefined, 204),
      method: 'PUT',
      path: '/user/password',
      body: { current: 'old one', password: 'new one!' },
    },
    {
      name: 'changePassword without a current password (passkey-only account)',
      run: (a) => a.changePassword({ password: 'first one' }),
      answer: json(undefined, 204),
      method: 'PUT',
      path: '/user/password',
      body: { password: 'first one' },
    },
    {
      name: 'resendVerification',
      run: (a) => a.resendVerification(),
      answer: json(undefined, 204),
      method: 'POST',
      path: '/email/verification-notification',
      body: {},
    },
    {
      name: 'enableTwoFactor',
      run: (a) => a.enableTwoFactor(),
      answer: json({
        secret: 'JBSWY3DPEHPK3PXP',
        otpauthUri: 'otpauth://totp/Acme:ada?secret=JBSWY3DPEHPK3PXP',
      }),
      method: 'POST',
      path: '/user/two-factor-authentication',
      body: {},
      result: {
        secret: 'JBSWY3DPEHPK3PXP',
        otpauthUri: 'otpauth://totp/Acme:ada?secret=JBSWY3DPEHPK3PXP',
      },
    },
    {
      name: 'confirmTwoFactor',
      run: (a) => a.confirmTwoFactor('123456'),
      answer: json({ recoveryCodes: ['aaaa-bbbb', 'cccc-dddd'] }),
      method: 'POST',
      path: '/user/confirmed-two-factor-authentication',
      body: { code: '123456' },
      result: ['aaaa-bbbb', 'cccc-dddd'],
    },
    {
      name: 'disableTwoFactor',
      run: (a) => a.disableTwoFactor(),
      answer: json(undefined, 204),
      method: 'DELETE',
      path: '/user/two-factor-authentication',
    },
    {
      name: 'regenerateRecoveryCodes',
      run: (a) => a.regenerateRecoveryCodes(),
      answer: json({ recoveryCodes: ['eeee-ffff'] }),
      method: 'POST',
      path: '/user/two-factor-recovery-codes',
      body: {},
      result: ['eeee-ffff'],
    },
    {
      name: 'revokeSession (the handle is encoded once)',
      run: (a) => a.revokeSession('h/1 2'),
      answer: json(undefined, 204),
      method: 'DELETE',
      path: '/user/sessions/h%2F1%202',
    },
    {
      name: 'revokeOtherSessions',
      run: (a) => a.revokeOtherSessions(),
      answer: json({ revoked: 3 }),
      method: 'DELETE',
      path: '/user/other-sessions',
      result: 3,
    },
    {
      name: 'revokeApiToken',
      run: (a) => a.revokeApiToken('t-1'),
      answer: json(undefined, 204),
      method: 'DELETE',
      path: '/user/api-tokens/t-1',
    },
    {
      name: 'removePasskey',
      run: (a) => a.removePasskey('p/1'),
      answer: json(undefined, 204),
      method: 'DELETE',
      path: '/user/passkeys/p%2F1',
    },
  ]

  it.each(cases)('$name', async (c) => {
    const { account, seen } = client(() => c.answer.clone())
    const result = await c.run(account)
    if ('result' in c) expect(result).toEqual(c.result)
    expect(seen).toHaveLength(1)
    expect(seen[0]?.method).toBe(c.method)
    expect(seen[0]?.url).toBe(`/api/auth${c.path}`)
    expect(seen[0]?.body).toEqual(c.body)
    expect(seen[0]?.headers['X-XSRF-TOKEN']).toBe('tok')
  })

  it('a step-up refusal (423) and a refused password (422 with issues) keep their codes', async () => {
    const { account } = client(() => problem(423, 'password_confirmation_required'))
    await expect(account.disableTwoFactor()).rejects.toMatchObject({
      problem: { status: 423, code: 'password_confirmation_required' },
    })
    const weak = client(() =>
      problem(422, 'weak_password', {
        issues: [{ path: ['password'], field: 'password', code: 'too_short', message: 'x' }],
      }),
    )
    await expect(
      weak.account.changePassword({ current: 'a', password: 'b' }),
    ).rejects.toMatchObject({
      problem: { status: 422, code: 'weak_password' },
    })
  })

  it('a 429 carries the wait in seconds', async () => {
    const { account } = client(() =>
      json({ type: 'about:blank', title: 'x', status: 429, code: 'rate_limited' }, 429, {
        'retry-after': '30',
      }),
    )
    await expect(account.confirmTwoFactor('1')).rejects.toMatchObject({
      problem: { retryAfter: 30 },
    })
  })

  it('refuses a setup answer that is not an otpauth URI, and codes that are not strings', async () => {
    const bad = client(() => json({ secret: 'S', otpauthUri: 'javascript:alert(1)' }))
    await expect(bad.account.enableTwoFactor()).rejects.toMatchObject({
      problem: { code: 'internal_error' },
    })
    const codes = client(() => json({ recoveryCodes: [1, 2] }))
    await expect(codes.account.confirmTwoFactor('1')).rejects.toMatchObject({
      problem: { code: 'internal_error' },
    })
  })
})

describe('lists: sessions, tokens, passkeys', () => {
  const session = {
    handle: 'h1',
    current: true,
    impersonated: false,
    label: null,
    method: 'password',
    createdAt: 1,
    lastSeenAt: 2,
    ip: '203.0.113.7',
    userAgent: 'Firefox',
  }
  const token = {
    id: 't1',
    name: 'CI',
    abilities: ['*'],
    createdAt: 1,
    lastUsedAt: null,
    expiresAt: null,
    teamId: null,
  }
  const passkey = { id: 'p1', name: 'Laptop', createdAt: 1, lastUsedAt: null, backedUp: true }

  it('read the JSON arrays auth answers with (and a { data } envelope), dropping malformed items', async () => {
    const { account, seen } = client(({ url }) => {
      if (url.endsWith('/user/sessions')) return json([session, { handle: 1 }])
      if (url.endsWith('/user/api-tokens')) return json({ data: [token, { id: 't2' }] })
      return json([passkey, null])
    })
    await expect(account.sessions()).resolves.toEqual([session])
    // The token list never carries a secret, and extra fields (teamId) are not copied.
    await expect(account.apiTokens()).resolves.toEqual([
      { id: 't1', name: 'CI', abilities: ['*'], createdAt: 1, lastUsedAt: null, expiresAt: null },
    ])
    await expect(account.passkeys()).resolves.toEqual([passkey])
    expect(seen.map((s) => `${s.method} ${s.url}`)).toEqual([
      'GET /api/auth/user/sessions',
      'GET /api/auth/user/api-tokens',
      'GET /api/auth/user/passkeys',
    ])
  })

  it('an unknown session method reads as "unknown"; a non-list answer is an error; 404 stays a 404', async () => {
    const odd = client(() =>
      json([{ ...session, method: 42, label: 'Signed in by an administrator' }]),
    )
    await expect(odd.account.sessions()).resolves.toEqual([
      { ...session, method: 'unknown', label: 'Signed in by an administrator' },
    ])
    const notList = client(() => json({ sessions: [] }))
    await expect(notList.account.sessions()).rejects.toMatchObject({
      problem: { code: 'internal_error' },
    })
    const off = client(() => problem(404, 'not_found'))
    await expect(off.account.passkeys()).rejects.toMatchObject({ problem: { status: 404 } })
  })
})
