// @vitest-environment jsdom
// Signing in to an account with two-factor authentication on (ui#43), against a fake API that
// answers exactly like @strutvane/auth 0.5.9:
// - `POST {auth}/sign-in` with the RIGHT password answers 401 `two_factor_required` and parks the
//   browser in a pending sign-in (a cookie); a wrong password answers 401 `invalid_credentials`;
// - `POST {auth}/two-factor-challenge` takes `{ code }` (TOTP) or `{ recoveryCode }` and answers
//   200 `{ status: 'signed-in' }` (no actor), 422 `invalid_code` for a wrong code, 422
//   `validation_failed` for neither field, 401 `unauthenticated` with no pending sign-in, and 429
//   with `Retry-After` when the account's attempts are used up;
// - `GET {auth}/me` answers `{ actor }` once signed in.
// The class of bug: the sign-in form treated EVERY 401 as "wrong password", so a correct password
// was reported as wrong. Each 401 code is checked here, on the screen, the dialog and the app.
import { render, screen, waitFor } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { defaultMessages } from '../src/core/messages.ts'
import { ApiProblemError, INTERNAL_ERROR_CODE } from '../src/core/problems.ts'
import { createSessionClient, type SessionActor } from '../src/core/session-client.ts'
import { DesignProvider } from '../src/design/DesignProvider.tsx'
import { plain } from '../src/design/plain/index.ts'
import { SignIn, SignInDialog } from '../src/react/SignIn.tsx'
import { StrutvaneApp } from '../src/react/StrutvaneApp.tsx'
import { manifest } from './fixtures/manifest.ts'
import { axeViolations } from './helpers.tsx'

const EMAIL = 'ada@hospital.test'
const PASSWORD = 'correct-password'
const TOTP = '123456'
const RECOVERY = 'a1b2c3d4e5-f6a7b8c9d0'
const WRONG_PASSWORD = 'The email or password is wrong.'

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': status >= 400 ? 'application/problem+json' : 'application/json',
      ...headers,
    },
  })
}
/** The problem shape auth's provider renders (title from `AUTH_ERRORS`). */
const problem = (status: number, code: string, title = code, headers = {}) =>
  json({ type: 'about:blank', title, status, code }, status, headers)

interface FakeAuth {
  readonly fetch: typeof fetch
  readonly calls: string[]
  readonly bodies: unknown[]
  /** The pending-sign-in cookie auth sets after a correct password (cleared when it expires). */
  pending: boolean
  signedIn: boolean
  /** Answer the challenge with 429 from now on. */
  locked: boolean
}

function fakeAuth(options: { twoFactor?: boolean } = {}): FakeAuth {
  const twoFactor = options.twoFactor ?? true
  const server: FakeAuth = {
    calls: [],
    bodies: [],
    pending: false,
    signedIn: false,
    locked: false,
    fetch: async (input, init) => {
      const url = new URL(String(input), 'http://app.test')
      const method = init?.method ?? 'GET'
      server.calls.push(`${method} ${url.pathname}`)
      const body: Record<string, unknown> =
        typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {}
      if (method !== 'GET') server.bodies.push(body)
      const actor = { actor: { id: 'u1', type: 'user', roles: ['admin'] } }
      switch (`${method} ${url.pathname}`) {
        case 'GET /api/auth/me':
          return server.signedIn ? json(actor) : problem(401, 'unauthenticated')
        case 'POST /api/auth/sign-in':
          if (body['email'] !== EMAIL || body['password'] !== PASSWORD)
            return problem(401, 'invalid_credentials', 'Invalid email or password')
          if (twoFactor) {
            server.pending = true
            return problem(401, 'two_factor_required', 'Two-factor authentication required')
          }
          server.signedIn = true
          return json(actor)
        case 'POST /api/auth/two-factor-challenge': {
          if (!server.pending) return problem(401, 'unauthenticated')
          if (server.locked)
            return problem(429, 'rate_limited', 'Too many', { 'retry-after': '17' })
          const ok =
            'code' in body
              ? body['code'] === TOTP
              : 'recoveryCode' in body
                ? body['recoveryCode'] === RECOVERY
                : undefined
          if (ok === undefined) return problem(422, 'validation_failed')
          if (!ok) return problem(422, 'invalid_code', 'The code is invalid')
          server.pending = false
          server.signedIn = true
          return json({ status: 'signed-in' })
        }
        case 'GET /.well-known/strutvane.json':
          return server.signedIn ? json(manifest) : problem(401, 'unauthenticated')
      }
      return problem(404, 'not_found')
    },
  }
  return server
}

const client = (server: FakeAuth) => createSessionClient({ apiUrl: '/api', fetch: server.fetch })

beforeEach(() => window.history.replaceState(null, '', '/'))
afterEach(() => window.history.replaceState(null, '', '/'))

describe('SessionClient.twoFactorChallenge (auth response shapes)', () => {
  it('sends only the TOTP code, then reads the actor from /me', async () => {
    const server = fakeAuth()
    const session = client(server)
    await expect(session.signIn(EMAIL, PASSWORD)).rejects.toMatchObject({
      problem: { status: 401, code: 'two_factor_required' },
    })
    const actor = await session.twoFactorChallenge?.({ code: TOTP })
    expect(actor).toEqual({ id: 'u1', type: 'user', roles: ['admin'] })
    expect(server.calls.slice(-2)).toEqual([
      'POST /api/auth/two-factor-challenge',
      'GET /api/auth/me',
    ])
    expect(server.bodies.at(-1)).toEqual({ code: TOTP })
  })

  it('sends a recovery code as `recoveryCode`, never together with `code`', async () => {
    const server = fakeAuth()
    const session = client(server)
    await session.signIn(EMAIL, PASSWORD).catch(() => undefined)
    await session.twoFactorChallenge?.({ recoveryCode: RECOVERY })
    expect(server.bodies.at(-1)).toEqual({ recoveryCode: RECOVERY })
  })

  it.each([
    ['a wrong code', 422, 'invalid_code', (s: FakeAuth) => s],
    [
      'no pending sign-in',
      401,
      'unauthenticated',
      (s: FakeAuth) => Object.assign(s, { pending: false }),
    ],
    ['a locked account', 429, 'rate_limited', (s: FakeAuth) => Object.assign(s, { locked: true })],
  ])('fails with the server problem for %s', async (_, status, code, arrange) => {
    const server = fakeAuth()
    const session = client(server)
    await session.signIn(EMAIL, PASSWORD).catch(() => undefined)
    arrange(server)
    await expect(session.twoFactorChallenge?.({ code: '000000' })).rejects.toMatchObject({
      problem: { status, code },
    })
    // A failed challenge never asks who is signed in.
    expect(server.calls.at(-1)).toBe('POST /api/auth/two-factor-challenge')
  })

  it('refuses a 200 that did not sign in (fails closed, never reports a session)', async () => {
    const session = createSessionClient({
      apiUrl: '/api',
      fetch: async () => json({ status: 'two-factor-required', methods: ['totp'] }),
    })
    const failure = await session.twoFactorChallenge?.({ code: TOTP }).catch((e: unknown) => e)
    expect(failure).toBeInstanceOf(ApiProblemError)
    expect((failure as ApiProblemError).problem.code).toBe(INTERNAL_ERROR_CODE)
  })
})

const signInScreen = (session: Parameters<typeof SignIn>[0]['session'], signedIn: SessionActor[]) =>
  render(
    <DesignProvider design={plain}>
      <SignIn
        session={session}
        appName="Hospital"
        messages={defaultMessages}
        onSignedIn={(actor) => signedIn.push(actor)}
      />
    </DesignProvider>,
  )

async function typePassword(password = PASSWORD) {
  const user = userEvent.setup()
  await user.type(screen.getByLabelText('Email'), EMAIL)
  await user.type(screen.getByLabelText('Password'), password)
  await user.click(screen.getByRole('button', { name: 'Sign in' }))
  return user
}

describe('<SignIn> with two-factor authentication on', () => {
  it('asks for the authenticator code after a correct password, never says it is wrong', async () => {
    const server = fakeAuth()
    const signedIn: SessionActor[] = []
    const { container } = signInScreen(client(server), signedIn)
    const user = await typePassword()
    const code = await screen.findByLabelText('Authentication code')
    expect(screen.queryByText(WRONG_PASSWORD)).toBeNull()
    expect(screen.getByRole('status')).toHaveTextContent('authenticator app')
    expect(code).toHaveFocus()
    expect(code).toHaveAttribute('autocomplete', 'one-time-code')
    expect(code).toHaveAttribute('inputmode', 'numeric')
    expect(await axeViolations(container)).toEqual([])
    // Authenticator apps group the digits: the space is dropped before sending.
    await user.type(code, '123 456')
    await user.click(screen.getByRole('button', { name: 'Verify' }))
    await waitFor(() => expect(signedIn).toHaveLength(1))
    expect(server.bodies.at(-1)).toEqual({ code: TOTP })
  })

  it('a wrong code keeps the step and says so; the right one then signs in', async () => {
    const server = fakeAuth()
    const signedIn: SessionActor[] = []
    signInScreen(client(server), signedIn)
    const user = await typePassword()
    await user.type(await screen.findByLabelText('Authentication code'), '999999')
    await user.click(screen.getByRole('button', { name: 'Verify' }))
    expect(await screen.findByText(/That code is wrong or has expired/)).toBeInTheDocument()
    expect(screen.queryByText(WRONG_PASSWORD)).toBeNull()
    expect(screen.getByLabelText('Authentication code')).toHaveValue('')
    await user.type(screen.getByLabelText('Authentication code'), TOTP)
    await user.click(screen.getByRole('button', { name: 'Verify' }))
    await waitFor(() => expect(signedIn).toHaveLength(1))
  })

  it('switches to a recovery code and sends it as `recoveryCode`', async () => {
    const server = fakeAuth()
    const signedIn: SessionActor[] = []
    signInScreen(client(server), signedIn)
    const user = await typePassword()
    await screen.findByLabelText('Authentication code')
    await user.click(screen.getByRole('button', { name: 'Use a recovery code instead' }))
    const field = screen.getByLabelText('Recovery code')
    expect(field).toHaveFocus()
    await user.type(field, RECOVERY)
    await user.click(screen.getByRole('button', { name: 'Verify' }))
    await waitFor(() => expect(signedIn).toHaveLength(1))
    expect(server.bodies.at(-1)).toEqual({ recoveryCode: RECOVERY })
  })

  it('an expired pending sign-in (401) goes back to the password with a reason', async () => {
    const server = fakeAuth()
    signInScreen(client(server), [])
    const user = await typePassword()
    await user.type(await screen.findByLabelText('Authentication code'), TOTP)
    server.pending = false
    await user.click(screen.getByRole('button', { name: 'Verify' }))
    expect(await screen.findByText(/The sign-in took too long/)).toBeInTheDocument()
    expect(screen.getByLabelText('Password')).toHaveValue('')
    expect(screen.queryByText(WRONG_PASSWORD)).toBeNull()
  })

  it('429 on the challenge shows the server wait', async () => {
    const server = fakeAuth()
    signInScreen(client(server), [])
    const user = await typePassword()
    await user.type(await screen.findByLabelText('Authentication code'), TOTP)
    server.locked = true
    await user.click(screen.getByRole('button', { name: 'Verify' }))
    expect(
      await screen.findByText('Too many attempts. Try again in 17 seconds.'),
    ).toBeInTheDocument()
  })

  it('a server error or a lost connection on the challenge keeps the step with the standard text', async () => {
    const server = fakeAuth()
    let mode: 'down' | 'offline' | undefined
    const flaky: typeof fetch = async (input, init) => {
      if (String(input).endsWith('/two-factor-challenge')) {
        if (mode === 'offline') throw new TypeError('Failed to fetch')
        if (mode === 'down') return problem(500, 'internal_error')
      }
      return server.fetch(input, init)
    }
    signInScreen(createSessionClient({ apiUrl: '/api', fetch: flaky }), [])
    const user = await typePassword()
    for (const [next, text] of [
      ['down', /Something went wrong on our side/],
      ['offline', /You appear to be offline/],
    ] as const) {
      mode = next
      await user.type(await screen.findByLabelText('Authentication code'), TOTP)
      await user.click(screen.getByRole('button', { name: 'Verify' }))
      expect(await screen.findByText(text)).toBeInTheDocument()
      expect(screen.getByLabelText('Authentication code')).toBeInTheDocument()
    }
  })

  it('"Back to sign in" returns to the password step', async () => {
    signInScreen(client(fakeAuth()), [])
    const user = await typePassword()
    await screen.findByLabelText('Authentication code')
    await user.click(screen.getByRole('button', { name: 'Back to sign in' }))
    expect(screen.getByLabelText('Password')).toBeInTheDocument()
    expect(screen.queryByLabelText('Authentication code')).toBeNull()
  })

  it('a wrong password is still "wrong" (401 invalid_credentials), with 2FA on or off', async () => {
    for (const twoFactor of [true, false]) {
      const view = signInScreen(client(fakeAuth({ twoFactor })), [])
      await typePassword('wrong-password')
      expect(await screen.findByText(WRONG_PASSWORD)).toBeInTheDocument()
      expect(screen.queryByLabelText('Authentication code')).toBeNull()
      view.unmount()
    }
  })

  it('a custom client without twoFactorChallenge says it cannot ask for the code', async () => {
    const server = fakeAuth()
    const session = client(server)
    signInScreen({ signIn: session.signIn }, [])
    await typePassword()
    expect(await screen.findByText(/cannot ask for/)).toBeInTheDocument()
    expect(screen.queryByText(WRONG_PASSWORD)).toBeNull()
  })

  it('"sign in again" (the dialog) finishes a two-factor sign-in too', async () => {
    const server = fakeAuth()
    const signedIn: SessionActor[] = []
    render(
      <DesignProvider design={plain}>
        <SignInDialog
          session={client(server)}
          messages={defaultMessages}
          onSignOut={() => undefined}
          onSignedIn={(actor) => signedIn.push(actor)}
        />
      </DesignProvider>,
    )
    const user = await typePassword()
    await user.type(await screen.findByLabelText('Authentication code'), TOTP)
    await user.click(screen.getByRole('button', { name: 'Verify' }))
    await waitFor(() => expect(signedIn).toHaveLength(1))
    // The dialog's own way out stays available on the code step.
    expect(screen.queryByText(WRONG_PASSWORD)).toBeNull()
  })
})

describe('<StrutvaneApp> with two-factor authentication on', () => {
  it('password, then code, lands in the app', async () => {
    const server = fakeAuth()
    render(<StrutvaneApp apiUrl="/api" appName="Hospital" fetch={server.fetch} tenancy={false} />)
    await screen.findByRole('heading', { name: 'Sign in to Hospital' })
    const user = await typePassword()
    await user.type(await screen.findByLabelText('Authentication code'), TOTP)
    await user.click(screen.getByRole('button', { name: 'Verify' }))
    // Looked up until it is there: the shell re-renders its <nav> once the manifest arrives.
    await waitFor(
      () => expect(screen.getByRole('navigation', { name: 'Main navigation' })).toBeInTheDocument(),
      { timeout: 3000 },
    )
    expect(server.calls).toContain('POST /api/auth/two-factor-challenge')
  })
})
