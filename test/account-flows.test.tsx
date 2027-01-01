// @vitest-environment jsdom
// The account flows of @strutvane/auth in <StrutvaneApp>, against a fake API that behaves like
// auth's engine after hardening-2:
// - leaving an impersonation answers 204 and SIGNS OUT: the app drops every cached record and
//   shows the sign-in screen, it never expects to be back as the admin;
// - the mailed verification link shows a confirm screen; only the button POSTs (with CSRF);
// - creating a token or registering a passkey may answer 423 `password_confirmation_required`:
//   the app asks for the password, confirms it, and retries once (a wrong password keeps asking).
import { render, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { type ReactElement, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { defaultMessages } from '../src/core/messages.ts'
import { ApiProblemError } from '../src/core/problems.ts'
import type { SessionClient } from '../src/core/session-client.ts'
import {
  isPasswordConfirmationCancelled,
  PASSWORD_CONFIRMATION_REQUIRED_CODE,
} from '../src/core/step-up.ts'
import { DesignProvider } from '../src/design/DesignProvider.tsx'
import { plain } from '../src/design/plain/index.ts'
import { usePasswordConfirmation } from '../src/react/PasswordConfirmation.tsx'
import { StrutvaneApp } from '../src/react/StrutvaneApp.tsx'
import { useSession } from '../src/react/session-context.ts'
import { manifest } from './fixtures/manifest.ts'
import { axeViolations, customers } from './helpers.tsx'

const ADMIN = { id: 'admin-1', name: 'Ada', email: 'ada@acme.test' }
const USER = { id: 'user-2', name: 'Bob', email: 'bob@acme.test' }
const PASSWORD = 'correct-password'

interface Call {
  readonly line: string
  readonly headers: Record<string, string>
  readonly body: string | undefined
}

interface FakeAuth {
  fetch: typeof fetch
  calls: Call[]
  /** Who the session cookie belongs to (`undefined`: signed out). */
  session: { userId: string; impersonatorId: string | null } | undefined
  /** Whether the step-up window is open. */
  confirmed: boolean
  /** Make DELETE /impersonate fail with this status. */
  failLeave?: number | undefined
  /** Make the action ask for confirmation even after it was given (a broken server). */
  alwaysRequireConfirmation?: boolean
  /** What the verify POST answers. */
  verifyAnswer: Response | (() => Response)
  tokens: number
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': status >= 400 ? 'application/problem+json' : 'application/json' },
  })
}
const problem = (status: number, code: string) =>
  json({ type: 'about:blank', title: code, status, code }, status)

function fakeAuth(session: FakeAuth['session']): FakeAuth {
  const server: FakeAuth = {
    calls: [],
    session,
    confirmed: false,
    verifyAnswer: json({ status: 'verified' }),
    tokens: 0,
    fetch: async (input, init) => {
      const url = new URL(String(input), 'http://app.test')
      const method = init?.method ?? 'GET'
      const line = `${method} ${url.pathname}`
      server.calls.push({
        line,
        headers: { ...(init?.headers as Record<string, string>) },
        body: typeof init?.body === 'string' ? init.body : undefined,
      })
      const s = server.session
      const actor = () => ({ actor: { id: s?.userId ?? '', type: 'user', roles: ['admin'] } })
      if (method === 'POST' && /^\/api\/v1\/auth\/email\/verify\/[^/]+\/[^/]+$/.test(url.pathname))
        return typeof server.verifyAnswer === 'function'
          ? server.verifyAnswer()
          : server.verifyAnswer.clone()
      switch (line) {
        case 'GET /api/v1/auth/me':
          return s ? json(actor()) : problem(401, 'unauthenticated')
        case 'GET /api/v1/auth/user': {
          if (!s) return problem(401, 'unauthenticated')
          const person = s.userId === USER.id ? USER : ADMIN
          return json({
            user: { ...person, emailVerified: true, twoFactorEnabled: false },
            impersonator: s.impersonatorId ? ADMIN : null,
            team: null,
            roles: [],
          })
        }
        case 'POST /api/v1/auth/sign-in': {
          const body = JSON.parse(String(init?.body)) as { password: string }
          if (body.password !== PASSWORD) return problem(401, 'invalid_credentials')
          server.session = { userId: ADMIN.id, impersonatorId: null }
          return json(actor())
        }
        case 'POST /api/v1/auth/sign-out':
          server.session = undefined
          return new Response(null, { status: 204 })
        case 'DELETE /api/v1/auth/impersonate':
          if (server.failLeave) return problem(server.failLeave, 'service_unavailable')
          if (!s?.impersonatorId) return problem(404, 'not_found')
          // auth hardening-2: the impersonation session ends and NO admin session is started.
          server.session = undefined
          return new Response(null, { status: 204 })
        case 'POST /api/v1/auth/user/confirm-password': {
          if (!s) return problem(401, 'unauthenticated')
          const body = JSON.parse(String(init?.body)) as { password: string }
          if (body.password !== PASSWORD) return problem(422, 'invalid_credentials')
          server.confirmed = true
          return new Response(null, { status: 204 })
        }
        case 'POST /api/v1/auth/user/api-tokens':
          if (!server.confirmed || server.alwaysRequireConfirmation)
            return problem(423, PASSWORD_CONFIRMATION_REQUIRED_CODE)
          server.tokens++
          return json({
            plainText: `${server.tokens}|plain-secret`,
            token: {
              id: `t${server.tokens}`,
              name: 'CI',
              abilities: [],
              createdAt: 1,
              lastUsedAt: null,
              expiresAt: null,
            },
          })
        case 'POST /api/v1/auth/user/passkeys/options':
          return json({ challenge: 'c' })
        case 'POST /api/v1/auth/user/passkeys':
          if (!server.confirmed) return problem(423, PASSWORD_CONFIRMATION_REQUIRED_CODE)
          return json({ id: 'p1', name: 'Laptop', createdAt: 1, lastUsedAt: null, backedUp: false })
        case 'GET /api/v1/auth/tenants':
          return json({ data: [] })
        case 'GET /.well-known/strutvane.json':
          return s ? json(manifest) : problem(401, 'unauthenticated')
      }
      if (!s) return problem(401, 'unauthenticated')
      if (line === 'GET /api/v1/customers') {
        // What the impersonated user may see differs from what the admin may see.
        const rows = s.impersonatorId ? customers.slice(0, 1) : customers
        return json({ data: rows, meta: { page: { size: 25, hasMore: false } } })
      }
      return problem(404, 'not_found')
    },
  }
  return server
}

const lines = (server: FakeAuth) => server.calls.map((c) => c.line)
const xsrf = { readCookies: () => 'XSRF-TOKEN=tok' }

beforeEach(() => window.history.replaceState(null, '', '/'))
afterEach(() => window.history.replaceState(null, '', '/'))

const app = (server: FakeAuth, extra: Partial<Parameters<typeof StrutvaneApp>[0]> = {}) =>
  render(
    <StrutvaneApp
      apiUrl="/api/v1"
      appName="Northwind"
      fetch={server.fetch}
      tenancy={false}
      xsrf={xsrf}
      {...extra}
    />,
  )

describe('impersonation: leaving signs out', () => {
  it('shows the banner, and Leave clears every cache and shows the sign-in screen', async () => {
    const server = fakeAuth({ userId: USER.id, impersonatorId: ADMIN.id })
    window.history.replaceState(null, '', '/customers')
    app(server)
    const user = userEvent.setup()
    const banner = await screen.findByText('You are using the app as Bob. Signed in by Ada.', {
      exact: false,
    })
    expect(banner.closest('[data-sv-part="impersonation"]')).not.toBeNull()
    expect(await screen.findByText('Acme GmbH')).toBeInTheDocument()
    expect(await axeViolations(document.body)).toEqual([])

    const before = server.calls.length
    await user.click(screen.getByRole('button', { name: 'Leave impersonation' }))
    expect(
      await screen.findByText(
        'You left the impersonation and were signed out. Sign in again to continue as yourself.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Sign in to Northwind' })).toBeInTheDocument()
    const after = server.calls.slice(before)
    expect(after[0]?.line).toBe('DELETE /api/v1/auth/impersonate')
    expect(after[0]?.headers['X-XSRF-TOKEN']).toBe('tok')
    // Nothing assumes the admin is back: no "who am I" call, no data request, no extra sign-out.
    expect(after.map((c) => c.line)).toEqual(['DELETE /api/v1/auth/impersonate'])
    expect(window.location.pathname).toBe('/')
    expect(screen.queryByText('Acme GmbH')).toBeNull()

    // The admin signs in as themselves: everything is fetched again (nothing came from a cache
    // filled while impersonating), and no banner shows.
    const signIn = server.calls.length
    await user.type(screen.getByLabelText('Email'), ADMIN.email)
    await user.type(screen.getByLabelText('Password'), PASSWORD)
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    await screen.findByRole('heading', { name: 'Welcome to Northwind' })
    await waitFor(() =>
      expect(lines(server).slice(signIn)).toEqual(
        expect.arrayContaining(['GET /.well-known/strutvane.json', 'GET /api/v1/auth/user']),
      ),
    )
    expect(screen.queryByRole('button', { name: 'Leave impersonation' })).toBeNull()
    await userEvent.setup().click(
      within(screen.getByRole('navigation', { name: 'Main navigation' })).getByRole('link', {
        name: 'Customers',
      }),
    )
    expect(await screen.findByText('Acme GmbH')).toBeInTheDocument()
    expect(await screen.findByText('Globex Inc')).toBeInTheDocument()
  })

  it('a leave the server did not confirm keeps the banner and says so (no unhandled rejection)', async () => {
    const server = fakeAuth({ userId: USER.id, impersonatorId: ADMIN.id })
    server.failLeave = 503
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => unhandled.push(reason)
    process.on('unhandledRejection', onUnhandled)
    try {
      app(server)
      const user = userEvent.setup()
      await user.click(await screen.findByRole('button', { name: 'Leave impersonation' }))
      expect(
        await screen.findByText(
          'Could not leave the impersonation. You are still using the app as Bob; please try again.',
        ),
      ).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Leave impersonation' })).toBeEnabled()
      expect(screen.queryByRole('heading', { name: 'Sign in to Northwind' })).toBeNull()
      // It works once the server answers.
      server.failLeave = undefined
      await user.click(screen.getByRole('button', { name: 'Leave impersonation' }))
      expect(
        await screen.findByRole('heading', { name: 'Sign in to Northwind' }),
      ).toBeInTheDocument()
      expect(unhandled).toEqual([])
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }
  })

  it('an impersonation that ended on the server (404) still signs out before the sign-in screen', async () => {
    const server = fakeAuth({ userId: USER.id, impersonatorId: ADMIN.id })
    app(server)
    const user = userEvent.setup()
    const leave = await screen.findByRole('button', { name: 'Leave impersonation' })
    server.session = { userId: USER.id, impersonatorId: null }
    await user.click(leave)
    await screen.findByRole('heading', { name: 'Sign in to Northwind' })
    expect(lines(server).slice(-2)).toEqual([
      'DELETE /api/v1/auth/impersonate',
      'POST /api/v1/auth/sign-out',
    ])
    expect(server.session).toBeUndefined()
  })

  it('no banner for a normal session; impersonation={false} with account={false} never asks', async () => {
    const server = fakeAuth({ userId: ADMIN.id, impersonatorId: null })
    const { unmount } = app(server)
    await screen.findByRole('heading', { name: 'Welcome to Northwind' })
    await waitFor(() => expect(lines(server)).toContain('GET /api/v1/auth/user'))
    expect(screen.queryByRole('button', { name: 'Leave impersonation' })).toBeNull()
    unmount()
    // `/user` also names the person in the user menu and feeds the account pages: it is not asked
    // only when both are off.
    const quiet = fakeAuth({ userId: USER.id, impersonatorId: ADMIN.id })
    app(quiet, { impersonation: false, account: false })
    await screen.findByRole('heading', { name: 'Welcome to Northwind' })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(lines(quiet)).not.toContain('GET /api/v1/auth/user')
  })
})

describe('email verification link', () => {
  const LINK = '/email/verify/user-2/abc123?expires=1790000000&signature=sig'

  it('opening the link only shows the screen; the button POSTs with CSRF; Continue enters the app', async () => {
    const server = fakeAuth({ userId: ADMIN.id, impersonatorId: null })
    window.history.replaceState(null, '', LINK)
    const { container } = app(server)
    const user = userEvent.setup()
    expect(
      await screen.findByRole('heading', { name: 'Confirm your email address' }),
    ).toBeInTheDocument()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(lines(server).filter((l) => l.includes('/email/verify/'))).toEqual([])
    expect(await axeViolations(container)).toEqual([])

    await user.click(screen.getByRole('button', { name: 'Confirm my email address' }))
    expect(await screen.findByText('Your email address is confirmed.')).toBeInTheDocument()
    const post = server.calls.find((c) => c.line.includes('/email/verify/'))
    expect(post?.line).toBe('POST /api/v1/auth/email/verify/user-2/abc123')
    expect(post?.headers['X-XSRF-TOKEN']).toBe('tok')
    expect(post?.headers['accept']).toContain('application/json')
    expect(server.calls.filter((c) => c.line.includes('/email/verify/'))).toHaveLength(1)

    const before = server.calls.length
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    expect(await screen.findByRole('heading', { name: 'Welcome to Northwind' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/')
    expect(lines(server).slice(before)).toContain('GET /api/v1/auth/me')
  })

  it('the query parts reach the server exactly; a signed-out visitor sees the screen too', async () => {
    const server = fakeAuth(undefined)
    window.history.replaceState(null, '', LINK)
    const seen: string[] = []
    const record: typeof fetch = async (input, init) => {
      seen.push(String(input))
      return server.fetch(input, init)
    }
    app(server, { fetch: record })
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Confirm my email address' }))
    await screen.findByText('Your email address is confirmed.')
    expect(seen.filter((u) => u.includes('/email/verify/'))).toEqual([
      expect.stringMatching(
        /\/api\/v1\/auth\/email\/verify\/user-2\/abc123\?expires=1790000000&signature=sig$/,
      ),
    ])
  })

  it.each([
    [problem(403, 'signature_expired'), 'This link has expired. Sign in and ask for a new one.'],
    [problem(403, 'invalid_signature'), 'This link is not valid. Sign in and ask for a new one.'],
    [problem(404, 'not_found'), 'This link is not valid. Sign in and ask for a new one.'],
    [
      problem(503, 'service_unavailable'),
      'The service is temporarily unavailable. Your changes are kept; please try again shortly.',
    ],
  ])('a refused link says why and keeps the button (%#)', async (answer, message) => {
    const server = fakeAuth(undefined)
    server.verifyAnswer = answer
    window.history.replaceState(null, '', LINK)
    app(server)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Confirm my email address' }))
    expect(await screen.findByText(message)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Confirm my email address' })).toBeEnabled()
  })

  it('a rate limit shows the wait; the network being down says so', async () => {
    const server = fakeAuth(undefined)
    server.verifyAnswer = () =>
      new Response(
        JSON.stringify({ type: 'about:blank', title: 'x', status: 429, code: 'rate_limited' }),
        {
          status: 429,
          headers: { 'content-type': 'application/problem+json', 'retry-after': '30' },
        },
      )
    window.history.replaceState(null, '', LINK)
    const { unmount } = app(server)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Confirm my email address' }))
    expect(
      await screen.findByText('Too many attempts. Try again in 30 seconds.'),
    ).toBeInTheDocument()
    unmount()
    const offline: typeof fetch = async (input, init) => {
      if (String(input).includes('/email/verify/')) throw new TypeError('Failed to fetch')
      return server.fetch(input, init)
    }
    app(server, { fetch: offline })
    await userEvent
      .setup()
      .click(await screen.findByRole('button', { name: 'Confirm my email address' }))
    expect(await screen.findByText(/You appear to be offline/)).toBeInTheDocument()
  })

  it('set-password: the earlier password was removed, so it links to choosing a new one', async () => {
    const server = fakeAuth(undefined)
    server.verifyAnswer = json({ status: 'set-password', token: 'reset/tok' })
    window.history.replaceState(null, '', LINK)
    app(server)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Confirm my email address' }))
    expect(
      await screen.findByText(
        'Your email address is confirmed. For your security, choose a new password to finish.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Choose a password' })).toHaveAttribute(
      'href',
      '/reset-password/reset%2Ftok',
    )
  })

  it('auth={false} has no verification screen', async () => {
    const server = fakeAuth({ userId: ADMIN.id, impersonatorId: null })
    window.history.replaceState(null, '', LINK)
    app(server, { auth: false })
    expect(await screen.findByText(/does not exist/)).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Confirm your email address' })).toBeNull()
  })
})

/** An app screen that creates a token and registers a passkey through `useSession()`. */
function AccountPage(): ReactElement {
  const { client, actor, withPasswordConfirmation } = useSession()
  const [out, setOut] = useState('')
  const run = async (action: () => Promise<string>) => {
    try {
      setOut(await withPasswordConfirmation(action))
    } catch (error) {
      setOut(isPasswordConfirmationCancelled(error) ? 'cancelled' : 'failed')
    }
  }
  return (
    <section>
      <h1>Account of {actor.id}</h1>
      <button
        type="button"
        onClick={() =>
          void run(async () => (await client.createApiToken({ name: 'CI' })).plainText)
        }
      >
        New token
      </button>
      <button
        type="button"
        onClick={() =>
          void run(async () => {
            await client.passkeyRegistrationOptions()
            return (await client.registerPasskey({ response: { id: 'cred' }, name: 'Laptop' })).name
          })
        }
      >
        Add passkey
      </button>
      <output>{out}</output>
    </section>
  )
}

describe('password_confirmation_required: prompt, confirm, retry once', () => {
  const accountApp = (server: FakeAuth) => {
    window.history.replaceState(null, '', '/account')
    return app(server, { routes: [{ path: '/account', element: <AccountPage /> }] })
  }

  it('a token: wrong password keeps asking, the right one confirms and the action runs again', async () => {
    const server = fakeAuth({ userId: ADMIN.id, impersonatorId: null })
    accountApp(server)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'New token' }))
    const dialog = await screen.findByRole('dialog', { name: 'Confirm your password' })
    expect(dialog).toHaveAccessibleDescription(
      'For your security, confirm your password to continue.',
    )
    expect(within(dialog).getByLabelText('Password')).toHaveFocus()
    expect(await axeViolations(document.body)).toEqual([])

    await user.type(within(dialog).getByLabelText('Password'), 'wrong-password')
    await user.click(within(dialog).getByRole('button', { name: 'Confirm' }))
    expect(
      await within(dialog).findByText('The password is wrong. Please try again.'),
    ).toBeInTheDocument()
    expect(within(dialog).getByLabelText('Password')).toHaveValue('')
    // A refused confirmation never retries the action.
    expect(lines(server).filter((l) => l.endsWith('/api-tokens'))).toHaveLength(1)

    await user.type(within(dialog).getByLabelText('Password'), PASSWORD)
    await user.click(within(dialog).getByRole('button', { name: 'Confirm' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(await screen.findByText('1|plain-secret')).toBeInTheDocument()
    const flow = lines(server).filter((l) => l.includes('/user/'))
    expect(flow).toEqual([
      'POST /api/v1/auth/user/api-tokens',
      'POST /api/v1/auth/user/confirm-password',
      'POST /api/v1/auth/user/confirm-password',
      'POST /api/v1/auth/user/api-tokens',
    ])
    const confirm = server.calls.find((c) => c.line.endsWith('/confirm-password'))
    expect(confirm?.headers['X-XSRF-TOKEN']).toBe('tok')

    // Inside the window, the next token needs no prompt.
    await user.click(screen.getByRole('button', { name: 'New token' }))
    expect(await screen.findByText('2|plain-secret')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('a passkey: the register step asks, and only that step is retried', async () => {
    const server = fakeAuth({ userId: ADMIN.id, impersonatorId: null })
    accountApp(server)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Add passkey' }))
    const dialog = await screen.findByRole('dialog', { name: 'Confirm your password' })
    await user.type(within(dialog).getByLabelText('Password'), PASSWORD)
    await user.keyboard('{Enter}')
    expect(await screen.findByText('Laptop')).toBeInTheDocument()
    expect(lines(server).filter((l) => l.includes('/passkeys'))).toEqual([
      'POST /api/v1/auth/user/passkeys/options',
      'POST /api/v1/auth/user/passkeys',
      'POST /api/v1/auth/user/passkeys/options',
      'POST /api/v1/auth/user/passkeys',
    ])
  })

  it('Cancel (or Escape) rejects with a cancellation; nothing is retried', async () => {
    const server = fakeAuth({ userId: ADMIN.id, impersonatorId: null })
    accountApp(server)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'New token' }))
    let dialog = await screen.findByRole('dialog', { name: 'Confirm your password' })
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(await screen.findByText('cancelled')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'New token' }))
    dialog = await screen.findByRole('dialog', { name: 'Confirm your password' })
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(lines(server).filter((l) => l.endsWith('/api-tokens'))).toHaveLength(2)
    expect(lines(server)).not.toContain('POST /api/v1/auth/user/confirm-password')
  })

  it('a server that still refuses after confirming gets one retry, never a prompt loop', async () => {
    const server = fakeAuth({ userId: ADMIN.id, impersonatorId: null })
    server.alwaysRequireConfirmation = true
    accountApp(server)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'New token' }))
    const dialog = await screen.findByRole('dialog', { name: 'Confirm your password' })
    await user.type(within(dialog).getByLabelText('Password'), PASSWORD)
    await user.click(within(dialog).getByRole('button', { name: 'Confirm' }))
    expect(await screen.findByText('failed')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(lines(server).filter((l) => l.endsWith('/api-tokens'))).toHaveLength(2)
  })

  it('a rate-limited confirmation shows the wait and keeps the dialog open', async () => {
    const server = fakeAuth({ userId: ADMIN.id, impersonatorId: null })
    const base = server.fetch
    server.fetch = async (input, init) =>
      String(input).endsWith('/confirm-password')
        ? new Response(
            JSON.stringify({ type: 'about:blank', title: 'x', status: 429, code: 'rate_limited' }),
            {
              status: 429,
              headers: { 'content-type': 'application/problem+json', 'retry-after': '12' },
            },
          )
        : base(input, init)
    accountApp(server)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'New token' }))
    const dialog = await screen.findByRole('dialog', { name: 'Confirm your password' })
    await user.type(within(dialog).getByLabelText('Password'), PASSWORD)
    await user.click(within(dialog).getByRole('button', { name: 'Confirm' }))
    expect(
      await within(dialog).findByText('Too many attempts. Try again in 12 seconds.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: 'Confirm your password' })).toBeInTheDocument()
  })
})

/** Two actions that both need a confirmation at once (they fail twice in total, then succeed). */
function TwoActions(props: { readonly session: Pick<SessionClient, 'confirmPassword'> }) {
  const stepUp = usePasswordConfirmation({ session: props.session, messages: defaultMessages })
  const [out, setOut] = useState<string[]>([])
  const go = () => {
    let attempts = 0
    const action = (name: string) => async () => {
      attempts++
      if (attempts <= 2)
        throw new ApiProblemError({
          type: 'about:blank',
          title: 'x',
          status: 423,
          code: PASSWORD_CONFIRMATION_REQUIRED_CODE,
        })
      return name
    }
    for (const name of ['a', 'b'])
      stepUp
        .withPasswordConfirmation(action(name))
        .then((v) => setOut((o) => [...o, v]))
        .catch(() => setOut((o) => [...o, `${name}:failed`]))
  }
  return (
    <>
      <button type="button" onClick={go}>
        Both
      </button>
      <output>{[...out].sort().join(',')}</output>
      {stepUp.dialog}
    </>
  )
}

let settled: unknown
/** Opens the prompt and records how it settled. */
function PendingPrompt() {
  const stepUp = usePasswordConfirmation({
    session: { confirmPassword: async () => undefined },
    messages: defaultMessages,
  })
  return (
    <>
      <button
        type="button"
        onClick={() => {
          void stepUp.confirm().then((v) => {
            settled = v
          })
        }}
      >
        Ask
      </button>
      {stepUp.dialog}
    </>
  )
}

function OutsideTheApp(): null {
  useSession()
  return null
}

describe('usePasswordConfirmation on its own', () => {
  it('two actions asking at once share one dialog and both continue after one confirmation', async () => {
    const confirmed: string[] = []
    const session = {
      confirmPassword: async (password: string) => {
        confirmed.push(password)
      },
    }
    render(
      <DesignProvider design={plain}>
        <TwoActions session={session} />
      </DesignProvider>,
    )
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Both' }))
    expect(await screen.findAllByRole('dialog')).toHaveLength(1)
    await user.type(screen.getByLabelText('Password'), PASSWORD)
    await user.click(screen.getByRole('button', { name: 'Confirm' }))
    expect(await screen.findByText('a,b')).toBeInTheDocument()
    expect(confirmed).toEqual([PASSWORD])
  })

  it('unmounting while a confirmation is pending cancels it (nothing waits forever)', async () => {
    settled = undefined
    const { unmount } = render(
      <DesignProvider design={plain}>
        <PendingPrompt />
      </DesignProvider>,
    )
    await userEvent.setup().click(screen.getByRole('button', { name: 'Ask' }))
    await screen.findByRole('dialog')
    unmount()
    await waitFor(() => expect(settled).toBe(false))
  })

  it('useSession outside <StrutvaneApp> says how to fix it', () => {
    const quiet = console.error
    console.error = () => undefined
    try {
      expect(() => render(<OutsideTheApp />)).toThrow(/inside <StrutvaneApp>/)
    } finally {
      console.error = quiet
    }
  })
})
