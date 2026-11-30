// @vitest-environment jsdom
// The password-reset screens in <StrutvaneApp>, against a fake API that answers like
// @strutvane/auth's engine:
// - `POST {auth}/forgot-password` answers `{ status: 'sent' }` for EVERY well-formed address, so the
//   screen after a request must be identical for a known and an unknown address;
// - `POST {auth}/reset-password` `{ token, password }` answers 204 and signs the account out
//   everywhere, 422 `invalid_token` for a wrong/used/expired link, 422 `weak_password` with issues
//   on `password`, 429 with `Retry-After`;
// - a switched-off feature answers 404.
import { render, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { defaultMessages } from '../src/core/messages.ts'
import { DesignProvider } from '../src/design/DesignProvider.tsx'
import { plain } from '../src/design/plain/index.ts'
import { ForgotPassword } from '../src/react/ForgotPassword.tsx'
import { SignIn } from '../src/react/SignIn.tsx'
import { StrutvaneApp } from '../src/react/StrutvaneApp.tsx'
import { manifest } from './fixtures/manifest.ts'
import { axeViolations } from './helpers.tsx'

const TOKEN = 'reset_tok-9f8e7d6c5b4a'
const KNOWN = 'ada@acme.test'
const PASSWORD = 'correct-password'
const NEW_PASSWORD = 'a much longer new password'

interface Call {
  readonly line: string
  readonly headers: Record<string, string>
  readonly body: string | undefined
  readonly referrerPolicy: string | undefined
}

type Answer = () => Response

interface FakeAuth {
  fetch: typeof fetch
  calls: Call[]
  signedIn: boolean
  /** Addresses a reset link was "mailed" to (the UI never sees this). */
  mailed: string[]
  /** Overrides for the two endpoints (default: behave like auth). */
  forgot?: Answer | undefined
  reset?: Answer | undefined
  /** Make every request fail at the transport (offline). */
  offline?: boolean
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': status >= 400 ? 'application/problem+json' : 'application/json',
      ...headers,
    },
  })
}
const problem = (
  status: number,
  code: string,
  extra: Record<string, unknown> = {},
  headers: Record<string, string> = {},
) => json({ type: 'about:blank', title: code, status, code, ...extra }, status, headers)

const passwordIssue = (code: string, message: string) => ({
  path: ['password'],
  field: 'password',
  code,
  message,
})

function fakeAuth(signedIn = false): FakeAuth {
  const server: FakeAuth = {
    calls: [],
    signedIn,
    mailed: [],
    fetch: async (input, init) => {
      const url = new URL(String(input), 'http://app.test')
      const method = init?.method ?? 'GET'
      const line = `${method} ${url.pathname}${url.search}`
      server.calls.push({
        line,
        headers: { ...(init?.headers as Record<string, string>) },
        body: typeof init?.body === 'string' ? init.body : undefined,
        referrerPolicy: init?.referrerPolicy,
      })
      if (server.offline && line !== 'GET /api/v1/auth/me') throw new TypeError('Failed to fetch')
      const actor = { actor: { id: 'u1', type: 'user', roles: ['admin'] } }
      switch (line) {
        case 'GET /api/v1/auth/me':
          return server.signedIn ? json(actor) : problem(401, 'unauthenticated')
        case 'GET /api/v1/auth/user':
          return server.signedIn
            ? json({ user: { id: 'u1', name: 'Ada', email: KNOWN }, impersonator: null })
            : problem(401, 'unauthenticated')
        case 'POST /api/v1/auth/sign-in': {
          const body = JSON.parse(String(init?.body)) as { password: string }
          if (body.password !== PASSWORD) return problem(401, 'invalid_credentials')
          server.signedIn = true
          return json(actor)
        }
        case 'POST /api/v1/auth/forgot-password': {
          if (server.forgot) return server.forgot()
          const body = JSON.parse(String(init?.body)) as { email: string }
          if (!body.email.includes('@'))
            return problem(422, 'validation_failed', {
              issues: [
                {
                  path: ['email'],
                  field: 'email',
                  code: 'invalid',
                  message: 'This value is invalid.',
                },
              ],
            })
          // Like auth: the lookup happens later; the answer is the same for every address.
          if (body.email === KNOWN) server.mailed.push(body.email)
          return json({ status: 'sent' })
        }
        case 'POST /api/v1/auth/reset-password': {
          if (server.reset) return server.reset()
          const body = JSON.parse(String(init?.body)) as { token: string; password: string }
          if (body.token !== TOKEN) return problem(422, 'invalid_token')
          if (body.password.length < 12)
            return problem(422, 'weak_password', {
              issues: [passwordIssue('too_short', 'This value is too short.')],
            })
          server.signedIn = false // a completed reset signs out everywhere
          return new Response(null, { status: 204 })
        }
        case 'GET /api/v1/auth/tenants':
          return json({ data: [] })
        case 'GET /.well-known/strutvane.json':
          return server.signedIn ? json(manifest) : problem(401, 'unauthenticated')
      }
      if (!server.signedIn) return problem(401, 'unauthenticated')
      if (line.startsWith('GET /api/v1/customers'))
        return json({ data: [], meta: { page: { size: 25, hasMore: false } } })
      return problem(404, 'not_found')
    },
  }
  return server
}

const xsrf = { readCookies: () => 'XSRF-TOKEN=tok' }

beforeEach(() => {
  window.history.replaceState(null, '', '/')
  document.title = ''
})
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

const lines = (server: FakeAuth) => server.calls.map((c) => c.line)
const posts = (server: FakeAuth, path: string) =>
  server.calls.filter((c) => c.line === `POST /api/v1/auth/${path}`)

const SENT =
  'If an account exists for that email address, we have sent it a link to reset the password. Check your inbox and your spam folder.'
const DONE =
  'Your password was changed and you were signed out everywhere. Sign in again with the new password.'
const INVALID_LINK = 'This password reset link is not valid or has expired. Ask for a new link.'

async function requestLink(email: string) {
  const user = userEvent.setup()
  await user.type(await screen.findByLabelText('Email'), email)
  await user.click(screen.getByRole('button', { name: 'Send the link' }))
  return user
}

/** The rendered page with React's generated ids blanked, for byte-for-byte comparison. */
const markup = (root: Element) =>
  root.innerHTML.replace(/«[^»]*»|:r[0-9a-z]+:|_r_[0-9a-z]+_/g, 'ID')

describe('forgot password: the request screen', () => {
  it('is linked from sign-in and opens without a reload', async () => {
    const server = fakeAuth()
    app(server)
    const user = userEvent.setup()
    const link = await screen.findByRole('link', { name: 'Forgot your password?' })
    expect(link.getAttribute('href')).toBe('/forgot-password')
    expect(link.closest('[data-sv-part="forgot-password-link"]')).not.toBeNull()
    await user.click(link)
    expect(await screen.findByRole('heading', { name: 'Reset your password' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/forgot-password')
    expect(await axeViolations(document.body)).toEqual([])
  })

  it('sends the address with the CSRF header and shows the neutral answer', async () => {
    const server = fakeAuth()
    window.history.replaceState(null, '', '/forgot-password')
    app(server)
    await requestLink(`  ${KNOWN} `)
    const status = await screen.findByText(SENT)
    expect(status.getAttribute('role')).toBe('status')
    const sent = posts(server, 'forgot-password')
    expect(sent).toHaveLength(1)
    expect(sent[0]?.headers['X-XSRF-TOKEN']).toBe('tok')
    expect(JSON.parse(sent[0]?.body ?? '')).toEqual({ email: KNOWN })
    expect(screen.queryByLabelText('Email')).toBeNull()
    expect(await axeViolations(document.body)).toEqual([])
  })

  it('shows exactly the same page for a known and an unknown address', async () => {
    const pages: string[] = []
    for (const email of [KNOWN, 'nobody@acme.test']) {
      const server = fakeAuth()
      window.history.replaceState(null, '', '/forgot-password')
      const view = app(server)
      await requestLink(email)
      await screen.findByText(SENT)
      pages.push(markup(view.container))
      expect(view.container.textContent).not.toContain(email)
      view.unmount()
    }
    expect(pages[0]).toBe(pages[1])
  })

  it('says a malformed address is invalid, on the field', async () => {
    const server = fakeAuth()
    window.history.replaceState(null, '', '/forgot-password')
    app(server)
    await requestLink('not-an-address')
    const message = await screen.findByText('Enter a valid email address.')
    const input = screen.getByLabelText('Email')
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(input.getAttribute('aria-describedby')).toBe(message.id)
    await waitFor(() => expect(document.activeElement).toBe(input))
    expect(screen.queryByText(SENT)).toBeNull()
  })

  it('shows the server wait on 429', async () => {
    const server = fakeAuth()
    server.forgot = () => problem(429, 'rate_limited', {}, { 'retry-after': '42' })
    window.history.replaceState(null, '', '/forgot-password')
    app(server)
    await requestLink(KNOWN)
    expect(
      await screen.findByText('Too many attempts. Try again in 42 seconds.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Send the link' })).toBeEnabled()
  })

  it('a 5xx shows the server message, never its details', async () => {
    const server = fakeAuth()
    server.forgot = () => problem(500, 'internal_error', { detail: 'mailer stack trace' })
    window.history.replaceState(null, '', '/forgot-password')
    app(server)
    await requestLink(KNOWN)
    expect(
      await screen.findByText('Something went wrong on our side. Your changes are kept.'),
    ).toBeInTheDocument()
    expect(document.body.textContent).not.toContain('stack trace')
    expect(screen.queryByText(SENT)).toBeNull()
  })

  it('offline: says so and keeps the form', async () => {
    const server = fakeAuth()
    server.offline = true
    window.history.replaceState(null, '', '/forgot-password')
    app(server)
    await requestLink(KNOWN)
    expect(await screen.findByText(defaultMessages['ui.problem.network'] ?? '')).toBeInTheDocument()
    expect(screen.getByLabelText('Email')).toHaveValue(KNOWN)
  })

  it('a 404 (password reset switched off) says it is not available', async () => {
    const server = fakeAuth()
    server.forgot = () => problem(404, 'not_found')
    window.history.replaceState(null, '', '/forgot-password')
    app(server)
    await requestLink(KNOWN)
    expect(
      await screen.findByText(
        'Password reset is not available here. Ask your administrator for help.',
      ),
    ).toBeInTheDocument()
  })

  it('one request at a time: a second submit while sending is ignored', async () => {
    const server = fakeAuth()
    let release: (() => void) | undefined
    server.forgot = () => json({ status: 'sent' })
    const slow: typeof fetch = async (input, init) => {
      if (String(input).endsWith('/forgot-password'))
        await new Promise<void>((resolve) => {
          release = resolve
        })
      return server.fetch(input, init)
    }
    window.history.replaceState(null, '', '/forgot-password')
    app(server, { fetch: slow })
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText('Email'), KNOWN)
    await user.click(screen.getByRole('button', { name: 'Send the link' }))
    expect(screen.getByRole('button', { name: 'Sending…' })).toBeDisabled()
    await user.type(screen.getByLabelText('Email'), '{Enter}')
    release?.()
    await screen.findByText(SENT)
    expect(posts(server, 'forgot-password')).toHaveLength(1)
  })

  it('"Back to sign in" returns to the sign-in screen', async () => {
    const server = fakeAuth()
    window.history.replaceState(null, '', '/forgot-password')
    app(server)
    const user = await requestLink(KNOWN)
    await screen.findByText(SENT)
    await user.click(screen.getByRole('link', { name: 'Back to sign in' }))
    expect(await screen.findByRole('heading', { name: 'Sign in to Northwind' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/')
  })

  it('passwordReset={false}: no link, and the path falls through to sign-in', async () => {
    const server = fakeAuth()
    window.history.replaceState(null, '', '/forgot-password')
    app(server, { passwordReset: false })
    expect(await screen.findByRole('heading', { name: 'Sign in to Northwind' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Forgot your password?' })).toBeNull()
    expect(posts(server, 'forgot-password')).toHaveLength(0)
  })

  it('works outside <StrutvaneApp>: its links are plain anchors without a router', async () => {
    const requested: string[] = []
    render(
      <DesignProvider design={plain}>
        <ForgotPassword
          session={{
            requestPasswordReset: async (email) => {
              requested.push(email)
            },
          }}
          appName="Northwind"
          messages={defaultMessages}
          signInPath="/login"
        />
        <SignIn
          session={{ signIn: async () => ({ id: 'u1', type: 'user', roles: [] }) }}
          appName="Northwind"
          messages={defaultMessages}
          onSignedIn={() => undefined}
          forgotPasswordPath="/forgot"
        />
      </DesignProvider>,
    )
    expect(screen.getByRole('link', { name: 'Back to sign in' }).getAttribute('href')).toBe(
      '/login',
    )
    expect(screen.getByRole('link', { name: 'Forgot your password?' }).getAttribute('href')).toBe(
      '/forgot',
    )
    // A click is left to the browser (a full page load): no router intercepts it.
    // Checked after React's own listener ran; then stopped, since jsdom cannot load pages.
    let preventedByApp: boolean | undefined
    const record = (event: Event) => {
      preventedByApp = event.defaultPrevented
      event.preventDefault()
    }
    window.addEventListener('click', record)
    try {
      screen.getByRole('link', { name: 'Forgot your password?' }).click()
    } finally {
      window.removeEventListener('click', record)
    }
    expect(preventedByApp).toBe(false)
    const form = document.querySelector('form[data-sv-part="forgot-password"]')
    if (!(form instanceof HTMLFormElement)) throw new Error('no forgot-password form')
    const user = userEvent.setup()
    await user.type(within(form).getByLabelText('Email'), KNOWN)
    await user.click(within(form).getByRole('button', { name: 'Send the link' }))
    expect(await screen.findByText(SENT)).toBeInTheDocument()
    expect(requested).toEqual([KNOWN])
  })
})

async function choose(password: string, confirmation = password) {
  const user = userEvent.setup()
  await user.type(await screen.findByLabelText('New password'), password)
  await user.type(screen.getByLabelText('Confirm the new password'), confirmation)
  await user.click(screen.getByRole('button', { name: 'Change password' }))
  return user
}

describe('reset password: the mailed link', () => {
  it('changes the password, then shows sign-in with the note (signed out)', async () => {
    const server = fakeAuth()
    window.history.replaceState(null, '', `/reset-password/${TOKEN}`)
    app(server)
    expect(
      await screen.findByRole('heading', { name: 'Choose a new password' }),
    ).toBeInTheDocument()
    expect(await axeViolations(document.body)).toEqual([])
    await choose(NEW_PASSWORD)
    expect(await screen.findByText(DONE)).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Sign in to Northwind' })).toBeInTheDocument()
    const sent = posts(server, 'reset-password')
    expect(sent).toHaveLength(1)
    expect(JSON.parse(sent[0]?.body ?? '')).toEqual({ token: TOKEN, password: NEW_PASSWORD })
    expect(sent[0]?.headers['X-XSRF-TOKEN']).toBe('tok')
    expect(sent[0]?.referrerPolicy).toBe('strict-origin')
    // The used link left the address bar (replaced, not pushed) and the token was never in a URL
    // the app requested, nor in the title.
    expect(window.location.pathname).toBe('/')
    expect(lines(server).some((l) => l.includes(TOKEN))).toBe(false)
    expect(document.title).toBe('Northwind')
    expect(document.title).not.toContain(TOKEN)
  })

  it('shows the screen while signed in, and the reset ends that session too', async () => {
    const server = fakeAuth(true)
    window.history.replaceState(null, '', `/reset-password/${TOKEN}`)
    app(server)
    expect(
      await screen.findByRole('heading', { name: 'Choose a new password' }),
    ).toBeInTheDocument()
    await choose(NEW_PASSWORD)
    expect(await screen.findByText(DONE)).toBeInTheDocument()
    // The app asked the server who is signed in after the reset, instead of assuming.
    const after = lines(server).slice(lines(server).indexOf('POST /api/v1/auth/reset-password'))
    expect(after).toContain('GET /api/v1/auth/me')
  })

  it('never renders the token and keeps the page title free of it', async () => {
    const server = fakeAuth()
    window.history.replaceState(null, '', `/reset-password/${TOKEN}`)
    const view = app(server)
    await screen.findByRole('heading', { name: 'Choose a new password' })
    await waitFor(() => expect(document.title).toBe('Northwind'))
    expect(view.container.innerHTML).not.toContain(TOKEN)
  })

  it('decodes the token once (the verify screen encodes it in the link)', async () => {
    const server = fakeAuth()
    server.reset = () => new Response(null, { status: 204 })
    window.history.replaceState(null, '', `/reset-password/${encodeURIComponent('a/b c')}`)
    app(server)
    await choose(NEW_PASSWORD)
    await screen.findByText(DONE)
    expect(JSON.parse(posts(server, 'reset-password')[0]?.body ?? '').token).toBe('a/b c')
  })

  it('a wrong or expired link says so and links to a new request', async () => {
    const server = fakeAuth()
    window.history.replaceState(null, '', '/reset-password/not-the-token')
    app(server)
    const user = await choose(NEW_PASSWORD)
    const message = await screen.findByText(INVALID_LINK)
    expect(message.getAttribute('role')).toBe('alert')
    expect(screen.queryByLabelText('New password')).toBeNull()
    expect(await axeViolations(document.body)).toEqual([])
    await user.click(screen.getByRole('link', { name: 'Ask for a new link' }))
    expect(await screen.findByRole('heading', { name: 'Reset your password' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/forgot-password')
  })

  it('an expired link (same invalid_token answer) shows the same message', async () => {
    const server = fakeAuth()
    server.reset = () =>
      problem(422, 'invalid_token', { title: 'This link or token is invalid or has expired.' })
    window.history.replaceState(null, '', `/reset-password/${TOKEN}`)
    app(server)
    await choose(NEW_PASSWORD)
    expect(await screen.findByText(INVALID_LINK)).toBeInTheDocument()
  })

  it('checks that the two passwords match before sending anything', async () => {
    const server = fakeAuth()
    window.history.replaceState(null, '', `/reset-password/${TOKEN}`)
    app(server)
    const user = await choose(NEW_PASSWORD, `${NEW_PASSWORD}!`)
    const message = await screen.findByText('The two passwords do not match.')
    const confirm = screen.getByLabelText('Confirm the new password')
    expect(confirm.getAttribute('aria-invalid')).toBe('true')
    expect(confirm.getAttribute('aria-describedby')).toBe(message.id)
    await waitFor(() => expect(document.activeElement).toBe(confirm))
    expect(posts(server, 'reset-password')).toHaveLength(0)
    // The same mistake again still moves focus back to the field.
    await user.click(screen.getByLabelText('New password'))
    await user.type(screen.getByLabelText('New password'), 'x')
    await user.click(screen.getByRole('button', { name: 'Change password' }))
    await waitFor(() => expect(document.activeElement).toBe(confirm))
    expect(posts(server, 'reset-password')).toHaveLength(0)
  })

  it("shows auth's password rules from the problem issues, on the field, and clears both fields", async () => {
    const server = fakeAuth()
    window.history.replaceState(null, '', `/reset-password/${TOKEN}`)
    app(server)
    await choose('too short')
    const message = await screen.findByText('This password is too short. Choose a longer one.')
    const field = screen.getByLabelText('New password')
    expect(field.getAttribute('aria-invalid')).toBe('true')
    expect(field.getAttribute('aria-describedby')).toBe(message.id)
    expect(field).toHaveValue('')
    expect(screen.getByLabelText('Confirm the new password')).toHaveValue('')
    await waitFor(() => expect(document.activeElement).toBe(field))
  })

  it('a breached password and an unknown rule: the catalog message, else the server text', async () => {
    const server = fakeAuth()
    server.reset = () =>
      problem(422, 'weak_password', {
        issues: [
          passwordIssue('compromised', 'server text'),
          passwordIssue('needs_emoji', 'Add an emoji, says the server.'),
        ],
      })
    window.history.replaceState(null, '', `/reset-password/${TOKEN}`)
    app(server)
    await choose(NEW_PASSWORD)
    expect(
      await screen.findByText(
        'This password has appeared in a data breach. Choose another one. Add an emoji, says the server.',
      ),
    ).toBeInTheDocument()
  })

  it('a 422 without password issues still says the password was refused', async () => {
    const server = fakeAuth()
    server.reset = () => problem(422, 'validation_failed')
    window.history.replaceState(null, '', `/reset-password/${TOKEN}`)
    app(server)
    await choose(NEW_PASSWORD)
    expect(await screen.findByText('Choose a different password.')).toBeInTheDocument()
  })

  it('issues on other fields go to the form message', async () => {
    const server = fakeAuth()
    server.reset = () =>
      problem(422, 'validation_failed', {
        issues: [
          { path: ['body'], field: 'body', code: 'json_required', message: 'Send JSON.' },
          passwordIssue('required', 'This field is required.'),
        ],
      })
    window.history.replaceState(null, '', `/reset-password/${TOKEN}`)
    app(server)
    await choose(NEW_PASSWORD)
    expect(await screen.findByText('Send JSON.')).toBeInTheDocument()
    expect(screen.getByText('Enter a new password.')).toBeInTheDocument()
  })

  it('shows the server wait on 429 and keeps the form', async () => {
    const server = fakeAuth()
    server.reset = () => problem(429, 'rate_limited', {}, { 'retry-after': '30' })
    window.history.replaceState(null, '', `/reset-password/${TOKEN}`)
    app(server)
    await choose(NEW_PASSWORD)
    expect(
      await screen.findByText('Too many attempts. Try again in 30 seconds.'),
    ).toBeInTheDocument()
    expect(screen.getByLabelText('New password')).toBeInTheDocument()
  })

  it('a 5xx shows the server message, never its details', async () => {
    const server = fakeAuth()
    server.reset = () => problem(503, 'service_unavailable', { detail: 'db down at host x' })
    window.history.replaceState(null, '', `/reset-password/${TOKEN}`)
    app(server)
    await choose(NEW_PASSWORD)
    expect(
      await screen.findByText(defaultMessages['ui.problem.unavailable'] ?? ''),
    ).toBeInTheDocument()
    expect(document.body.textContent).not.toContain('host x')
  })

  it('offline: says so, keeps the form, and a retry can succeed', async () => {
    const server = fakeAuth()
    server.offline = true
    window.history.replaceState(null, '', `/reset-password/${TOKEN}`)
    app(server)
    await choose(NEW_PASSWORD)
    expect(await screen.findByText(defaultMessages['ui.problem.network'] ?? '')).toBeInTheDocument()
    server.offline = false
    await choose(NEW_PASSWORD)
    expect(await screen.findByText(DONE)).toBeInTheDocument()
  })

  it('a 404 (password reset switched off) says it is not available', async () => {
    const server = fakeAuth()
    server.reset = () => problem(404, 'not_found')
    window.history.replaceState(null, '', `/reset-password/${TOKEN}`)
    app(server)
    await choose(NEW_PASSWORD)
    expect(
      await screen.findByText(
        'Password reset is not available here. Ask your administrator for help.',
      ),
    ).toBeInTheDocument()
  })

  it('passwordReset={false}: the link path falls through to sign-in', async () => {
    const server = fakeAuth()
    window.history.replaceState(null, '', `/reset-password/${TOKEN}`)
    app(server, { passwordReset: false })
    expect(await screen.findByRole('heading', { name: 'Sign in to Northwind' })).toBeInTheDocument()
    expect(screen.queryByLabelText('New password')).toBeNull()
  })

  it('auth={false}: no reset screen (there is no auth to talk to)', async () => {
    const server = fakeAuth(true)
    window.history.replaceState(null, '', `/reset-password/${TOKEN}`)
    app(server, { auth: false })
    expect(
      await screen.findByText('This page does not exist, or you do not have access to it.'),
    ).toBeInTheDocument()
    expect(screen.queryByLabelText('New password')).toBeNull()
  })
})
