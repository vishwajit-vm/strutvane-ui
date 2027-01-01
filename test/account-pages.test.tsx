// @vitest-environment jsdom
// The user menu, the Profile page and the Security page inside <StrutvaneApp>, against a fake
// server that answers with @strutvane/auth 0.5.9's real shapes and Problems
// (src/engine/http/routes.ts, src/provider.ts, src/features-report.ts): who is signed in, the
// password change (wrong current password, weak password, mismatch), two-factor setup with the QR
// code and recovery codes (a wrong code, the 423 password step-up), browser sessions, API tokens,
// passkeys (409 last sign-in method), and sections hidden when auth turns a feature off.
import { render, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StrutvaneApp } from '../src/react/StrutvaneApp.tsx'
import { manifest } from './fixtures/manifest.ts'
import { axeViolations } from './helpers.tsx'
import { userMenuButton } from './menu-helpers.ts'

const PASSWORD = 'correct-password'
const OTPAUTH = 'otpauth://totp/Northwind:ada%40acme.test?secret=JBSWY3DPEHPK3PXP&issuer=Northwind'

interface Server {
  fetch: typeof fetch
  lines: string[]
  bodies: Record<string, unknown>
  features: Record<string, boolean> | undefined
  impersonator: { id: string; name: string; email: string } | null
  emailVerified: boolean
  twoFactor: boolean
  pendingTwoFactor: boolean
  confirmed: boolean
  sessions: Record<string, unknown>[]
  tokens: Record<string, unknown>[]
  passkeys: Record<string, unknown>[]
  /** Routes that answer 404 (a feature auth turned off). */
  off: Set<string>
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': status >= 400 ? 'application/problem+json' : 'application/json' },
  })
const problem = (status: number, code: string, extra: Record<string, unknown> = {}) =>
  json({ type: 'about:blank', title: code, status, code, ...extra }, status)
const none = () => new Response(null, { status: 204 })

function fakeAuth(): Server {
  const server: Server = {
    lines: [],
    bodies: {},
    features: {
      screens: true,
      password: true,
      emailLink: false,
      registration: false,
      emailVerification: true,
      passwordReset: true,
      twoFactor: true,
      passkeys: true,
      apiTokens: true,
      browserSessions: true,
      teams: true,
      recoveryHint: false,
    },
    impersonator: null,
    emailVerified: false,
    twoFactor: false,
    pendingTwoFactor: false,
    confirmed: false,
    sessions: [
      {
        handle: 'h-current',
        current: true,
        impersonated: false,
        label: null,
        method: 'password',
        createdAt: Date.UTC(2026, 11, 1),
        lastSeenAt: Date.UTC(2026, 11, 31),
        ip: '203.0.113.7',
        userAgent: 'Firefox on Linux',
      },
      {
        handle: 'h-phone',
        current: false,
        impersonated: false,
        label: null,
        method: 'passkey',
        createdAt: Date.UTC(2026, 11, 2),
        lastSeenAt: Date.UTC(2026, 11, 30),
        ip: '198.51.100.4',
        userAgent: 'Safari on iPhone',
      },
    ],
    tokens: [
      {
        id: 'tok-1',
        name: 'CI',
        abilities: ['*'],
        createdAt: 1,
        lastUsedAt: null,
        expiresAt: null,
        teamId: null,
      },
    ],
    passkeys: [{ id: 'pk-1', name: 'Laptop', createdAt: 1, lastUsedAt: null, backedUp: true }],
    off: new Set(),
    fetch: async (input, init) => {
      const url = new URL(String(input), 'http://app.test')
      const method = init?.method ?? 'GET'
      const path = url.pathname.replace(/^\/api\/auth/, '')
      const line = `${method} ${path}`
      server.lines.push(line)
      const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined
      server.bodies[line] = body
      if (server.off.has(line)) return problem(404, 'not_found')
      const stepUp = () =>
        server.confirmed ? undefined : problem(423, 'password_confirmation_required')
      switch (line) {
        case 'GET /.well-known/strutvane.json':
          return json(manifest)
        case 'GET /me':
          return json({ actor: { id: 'u1', type: 'user', roles: ['admin'], tenantId: 't-2' } })
        case 'GET /user':
          return json({
            user: {
              id: 'u1',
              name: 'Ada Lovelace',
              email: 'ada@acme.test',
              emailVerified: server.emailVerified,
              twoFactorEnabled: server.twoFactor,
            },
            session: { method: 'password', createdAt: 1, passwordConfirmedAt: null },
            impersonator: server.impersonator,
            team: { id: 't-2', name: 'North Branch', slug: 'north', role: 'owner' },
            roles: ['admin'],
          })
        case 'GET /features':
          return server.features ? json(server.features) : problem(404, 'not_found')
        case 'GET /tenants':
          return json({
            data: [
              { tenantId: 't-1', name: 'Head Office', slug: 'hq', roles: ['member'] },
              { tenantId: 't-2', name: 'North Branch', slug: 'north', roles: ['owner'] },
            ],
          })
        case 'POST /sign-out':
          return none()
        case 'POST /email/verification-notification':
          return none()
        case 'POST /user/confirm-password': {
          const { password } = body as { password: string }
          if (password !== PASSWORD) return problem(422, 'invalid_credentials')
          server.confirmed = true
          return none()
        }
        case 'PUT /user/password': {
          const { current, password } = body as { current?: string; password: string }
          if (current !== PASSWORD)
            return problem(422, 'validation_failed', {
              issues: [
                {
                  path: ['current'],
                  field: 'current',
                  code: 'mismatch',
                  message: 'Wrong password.',
                },
              ],
            })
          if (password.length < 12)
            return problem(422, 'weak_password', {
              issues: [
                { path: ['password'], field: 'password', code: 'too_short', message: 'Too short.' },
              ],
            })
          return none()
        }
        case 'POST /user/two-factor-authentication':
          server.pendingTwoFactor = true
          return json({ secret: 'JBSWY3DPEHPK3PXP', otpauthUri: OTPAUTH })
        case 'POST /user/confirmed-two-factor-authentication': {
          const { code } = body as { code: string }
          if (!server.pendingTwoFactor || code !== '123456') return problem(422, 'invalid_code')
          server.twoFactor = true
          return json({ recoveryCodes: ['aaaa-bbbb', 'cccc-dddd'] })
        }
        case 'POST /user/two-factor-recovery-codes':
          return stepUp() ?? json({ recoveryCodes: ['eeee-ffff'] })
        case 'DELETE /user/two-factor-authentication': {
          const refused = stepUp()
          if (refused) return refused
          server.twoFactor = false
          return none()
        }
        case 'GET /user/sessions':
          return json(server.sessions)
        case 'DELETE /user/other-sessions': {
          const refused = stepUp()
          if (refused) return refused
          const revoked = server.sessions.filter((s) => s['current'] !== true).length
          server.sessions = server.sessions.filter((s) => s['current'] === true)
          return json({ revoked })
        }
        case 'GET /user/api-tokens':
          return json(server.tokens)
        case 'POST /user/api-tokens': {
          const refused = stepUp()
          if (refused) return refused
          const { name } = body as { name: string }
          const token = {
            id: 'tok-2',
            name,
            abilities: [],
            createdAt: 2,
            lastUsedAt: null,
            expiresAt: null,
          }
          server.tokens = [...server.tokens, token]
          return json({ plainText: '2|brand-new-secret', token })
        }
        case 'GET /user/passkeys':
          return json(server.passkeys)
        case 'POST /user/passkeys/options':
          return stepUp() ?? json({ challenge: 'Y2hhbGxlbmdl', rp: { name: 'Northwind' } })
        case 'POST /user/passkeys': {
          const passkey = {
            id: 'pk-2',
            name: 'Phone',
            createdAt: 3,
            lastUsedAt: null,
            backedUp: false,
          }
          server.passkeys = [...server.passkeys, passkey]
          return json(passkey)
        }
      }
      const sessionMatch = /^DELETE \/user\/sessions\/(.+)$/.exec(line)
      if (sessionMatch) {
        server.sessions = server.sessions.filter(
          (s) => s['handle'] !== decodeURIComponent(sessionMatch[1] ?? ''),
        )
        return none()
      }
      const tokenMatch = /^DELETE \/user\/api-tokens\/(.+)$/.exec(line)
      if (tokenMatch) {
        server.tokens = server.tokens.filter((s) => s['id'] !== tokenMatch[1])
        return none()
      }
      if (/^DELETE \/user\/passkeys\/.+$/.test(line)) return problem(409, 'last_sign_in_method')
      if (line.startsWith('GET /'))
        return json({ data: [], meta: { page: { size: 25, hasMore: false } } })
      return problem(404, 'not_found')
    },
  }
  return server
}

const app = (server: Server, extra: Partial<Parameters<typeof StrutvaneApp>[0]> = {}) =>
  render(
    <StrutvaneApp
      apiUrl="/api"
      appName="Northwind"
      fetch={server.fetch}
      xsrf={{ readCookies: () => 'XSRF-TOKEN=tok' }}
      {...extra}
    />,
  )

const confirmPassword = async (user: ReturnType<typeof userEvent.setup>) => {
  const dialog = await screen.findByRole('dialog', { name: 'Confirm your password' })
  await user.type(within(dialog).getByLabelText('Password'), PASSWORD)
  await user.click(within(dialog).getByRole('button', { name: 'Confirm' }))
}

beforeEach(() => window.history.replaceState(null, '', '/'))
afterEach(() => window.history.replaceState(null, '', '/'))

describe('the user menu in the app', () => {
  it('replaces the bare Sign out button: who is signed in, roles, workspace, Profile, Security', async () => {
    const server = fakeAuth()
    app(server, {
      can: (permission) => permission === 'billing.view',
      userMenuItems: [
        { id: 'billing', label: 'Billing', to: '/billing', permission: 'billing.view' },
        { id: 'audit', label: 'Audit', to: '/audit', permission: 'audit.view' },
      ],
    })
    const user = userEvent.setup()
    const trigger = await screen.findByRole('button', { name: 'Ada Lovelace: account menu' })
    expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull()
    expect(screen.getByRole('button', { name: /^Workspace: North Branch/ })).toBeInTheDocument()
    await user.click(trigger)
    const identity = document.querySelector('[data-sv-part="user-menu-identity"]')
    expect(identity).toHaveTextContent('Ada Lovelace')
    expect(identity).toHaveTextContent('ada@acme.test')
    expect(identity).toHaveTextContent('Role: Admin')
    expect(identity).toHaveTextContent('Workspace: North Branch (Owner)')
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'Profile',
      'Security',
      'Billing',
      'Sign out',
    ])
    expect(await axeViolations(document.body)).toEqual([])
    await user.click(screen.getByRole('menuitem', { name: 'Profile' }))
    expect(await screen.findByRole('heading', { name: 'Profile', level: 1 })).toBeInTheDocument()
  })

  it('while impersonating: the notice, Leave impersonation, and a Security page that changes nothing', async () => {
    const server = fakeAuth()
    server.impersonator = { id: 'root', name: 'Root Admin', email: 'root@acme.test' }
    window.history.replaceState(null, '', '/user/security')
    app(server)
    const user = userEvent.setup()
    expect(
      await screen.findByText('You are using the app as Ada Lovelace', { exact: false }),
    ).toBeInTheDocument()
    await user.click(await userMenuButton())
    expect(document.querySelector('[data-sv-part="user-menu-impersonation"]')).toHaveTextContent(
      'Signed in by Root Admin (impersonation)',
    )
    expect(screen.getByRole('menuitem', { name: 'Leave impersonation' })).toBeInTheDocument()
    await user.keyboard('{Escape}')
    const page = document.querySelector('[data-sv-part="security"]') as HTMLElement
    expect(within(page).getByRole('status')).toHaveTextContent('Ada Lovelace')
    expect(within(page).queryByRole('heading', { name: 'Password' })).toBeNull()
    expect(server.lines.some((l) => l.startsWith('GET /user/sessions'))).toBe(false)
  })

  it('account={false}: no Profile or Security entries and no such pages', async () => {
    const server = fakeAuth()
    app(server, { account: false })
    const user = userEvent.setup()
    await screen.findByRole('heading', { name: 'Welcome to Northwind' })
    await user.click(await userMenuButton())
    expect(screen.queryByRole('menuitem', { name: 'Profile' })).toBeNull()
    expect(screen.getByRole('menuitem', { name: 'Sign out' })).toBeInTheDocument()
  })
})

describe('the shell mounts once (ui#53)', () => {
  /** The fake server, with the manifest held back until `release()`. */
  function slowManifest(): { server: Server; release: () => void } {
    const server = fakeAuth()
    let release = (): void => undefined
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const answer = server.fetch
    server.fetch = async (input, init) => {
      if (new URL(String(input), 'http://app.test').pathname === '/.well-known/strutvane.json')
        await held
      return answer(input, init)
    }
    return { server, release }
  }

  it('a user menu opened before the manifest arrives stays open, and navigation updates', async () => {
    const { server, release } = slowManifest()
    app(server)
    const user = userEvent.setup()
    const trigger = await userMenuButton()
    // The manifest is still loading: the page says so and the sidebar has no resources yet.
    expect(screen.getByText('Loading…')).toBeInTheDocument()
    const nav = screen.getByRole('navigation', { name: 'Main navigation' })
    expect(within(nav).queryByRole('link', { name: 'Customers' })).toBeNull()
    await user.click(trigger)
    expect(trigger).toHaveAttribute('aria-expanded', 'true')

    release()
    // Navigation and the page follow the manifest...
    expect(await within(nav).findByRole('link', { name: 'Customers' })).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: 'Welcome to Northwind' })).toBeInTheDocument()
    // ...while the shell was never replaced: the same elements, the menu still open.
    expect(screen.getByRole('navigation', { name: 'Main navigation' })).toBe(nav)
    expect(await userMenuButton()).toBe(trigger)
    expect(trigger.isConnected).toBe(true)
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('menu', { name: 'Ada Lovelace: account menu' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Profile' })).toBeInTheDocument()
  })

  it('the workspace switcher opened before the manifest arrives stays open too', async () => {
    const { server, release } = slowManifest()
    app(server)
    const user = userEvent.setup()
    const switcher = await screen.findByRole('button', { name: /^Workspace: North Branch/ })
    await user.click(switcher)
    expect(switcher).toHaveAttribute('aria-expanded', 'true')
    release()
    expect(await screen.findByRole('heading', { name: 'Welcome to Northwind' })).toBeInTheDocument()
    expect(switcher.isConnected).toBe(true)
    expect(switcher).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('option', { name: /^Head Office\b/ })).toBeInTheDocument()
  })
})

describe('Profile', () => {
  it('shows the account, roles and workspaces, and sends the verification email again', async () => {
    const server = fakeAuth()
    window.history.replaceState(null, '', '/user/profile')
    app(server)
    const user = userEvent.setup()
    const page = await screen.findByRole('heading', { name: 'Profile', level: 1 })
    const main = page.closest('[data-sv-part="profile"]') as HTMLElement
    await within(main).findByText('ada@acme.test')
    expect(within(main).getByText('Not verified')).toBeInTheDocument()
    expect(within(main).getByText('Head Office · Member')).toBeInTheDocument()
    expect(within(main).getByText('North Branch · Owner')).toHaveAttribute('aria-current', 'true')
    expect(within(main).getByRole('link', { name: 'Go to Security' })).toHaveAttribute(
      'href',
      '/user/security',
    )
    expect(await axeViolations(document.body)).toEqual([])
    await user.click(
      within(main).getByRole('button', { name: 'Send the verification email again' }),
    )
    expect(
      await within(main).findByText('We sent a new verification link to ada@acme.test.'),
    ).toBeInTheDocument()
    expect(server.lines).toContain('POST /email/verification-notification')
  })

  it('offers no resend once verified, or when auth does not send verification mails', async () => {
    const server = fakeAuth()
    server.features = { ...server.features, emailVerification: false }
    window.history.replaceState(null, '', '/user/profile')
    app(server)
    await screen.findByText('ada@acme.test')
    expect(screen.queryByRole('button', { name: 'Send the verification email again' })).toBeNull()
  })
})

describe('Security', () => {
  const open = async (server: Server) => {
    window.history.replaceState(null, '', '/user/security')
    app(server)
    return screen.findByRole('heading', { name: 'Security', level: 1 })
  }

  it('shows every section auth offers and passes axe', async () => {
    const server = fakeAuth()
    await open(server)
    for (const name of [
      /^Password$/,
      /^Two-factor authentication/,
      /^Passkeys$/,
      /^Browser sessions$/,
      /^API tokens$/,
    ])
      expect(await screen.findByRole('heading', { name })).toBeInTheDocument()
    await screen.findByText('Safari on iPhone')
    expect(document.title).toBe('Security · Northwind')
    expect(await axeViolations(document.body)).toEqual([])
  })

  it('hides what auth turned off (features), and a section whose route answers 404', async () => {
    const server = fakeAuth()
    server.features = { ...server.features, apiTokens: false, passkeys: false }
    server.off.add('GET /user/sessions')
    await open(server)
    await screen.findByRole('heading', { name: 'Password' })
    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: 'Browser sessions' })).toBeNull(),
    )
    expect(screen.queryByRole('heading', { name: 'API tokens' })).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Passkeys' })).toBeNull()
    expect(server.lines).not.toContain('GET /user/api-tokens')
  })

  it('password: a mismatch is caught here; a wrong current password and a weak one say so', async () => {
    const server = fakeAuth()
    await open(server)
    const user = userEvent.setup()
    const current = await screen.findByLabelText(/^Current password/)
    const next = screen.getByLabelText(/^New password/)
    const again = screen.getByLabelText(/^Confirm the new password/)
    const submit = screen.getByRole('button', { name: 'Change password' })

    await user.type(current, PASSWORD)
    await user.type(next, 'a-long-new-password')
    await user.type(again, 'something-else')
    await user.click(submit)
    expect(server.lines).not.toContain('PUT /user/password')
    expect(again).toHaveAttribute('aria-invalid', 'true')

    await user.type(current, 'wrong')
    await user.type(next, 'a-long-new-password')
    await user.type(again, 'a-long-new-password')
    await user.click(submit)
    expect(await screen.findByText('The current password is wrong.')).toBeInTheDocument()
    await waitFor(() => expect(current).toHaveFocus())
    expect(current).toHaveValue('')

    await user.type(current, PASSWORD)
    await user.type(next, 'short')
    await user.type(again, 'short')
    await user.click(submit)
    await waitFor(() => expect(next).toHaveAttribute('aria-invalid', 'true'))

    await user.type(current, PASSWORD)
    await user.type(next, 'a-long-new-password')
    await user.type(again, 'a-long-new-password')
    await user.click(submit)
    expect(
      await screen.findByText('Your password was changed. Your other devices were signed out.'),
    ).toBeInTheDocument()
    expect(server.bodies['PUT /user/password']).toEqual({
      current: PASSWORD,
      password: 'a-long-new-password',
    })
  })

  it('two-factor: QR and key, a wrong code, then the recovery codes once; turning off asks first', async () => {
    const server = fakeAuth()
    await open(server)
    const user = userEvent.setup()
    await user.click(
      await screen.findByRole('button', { name: 'Set up two-factor authentication' }),
    )
    const qr = await screen.findByRole('img', {
      name: 'QR code of the setup key for your authenticator app',
    })
    expect(qr.tagName.toLowerCase()).toBe('svg')
    expect(qr.querySelector('path')?.getAttribute('d')).toMatch(/^M4,4h1v1h-1z/)
    expect(document.querySelector('[data-sv-part="two-factor-key"]')).toHaveTextContent(
      'JBSW Y3DP EHPK 3PXP',
    )
    expect(
      screen.getByRole('link', { name: 'Open in an authenticator app on this device' }),
    ).toHaveAttribute('href', OTPAUTH)
    expect(await axeViolations(document.body)).toEqual([])

    const code = screen.getByLabelText(/^Code from the app/)
    await user.type(code, '000000')
    await user.click(screen.getByRole('button', { name: 'Turn on' }))
    expect(
      await screen.findByText('That code is wrong or has expired. Please try again.'),
    ).toBeInTheDocument()
    expect(code).toHaveAttribute('aria-invalid', 'true')
    expect(code).toHaveValue('')

    await user.type(code, '123456')
    await user.click(screen.getByRole('button', { name: 'Turn on' }))
    const list = await screen.findByRole('list', { name: 'Recovery codes' })
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['aaaa-bbbb', 'cccc-dddd'])
    await user.click(screen.getByRole('button', { name: 'I have saved them' }))
    expect(screen.queryByText('aaaa-bbbb')).toBeNull()
    expect(await screen.findByText('On')).toBeInTheDocument()

    // Turn off: "are you sure?", then the password (423), then done.
    await user.click(screen.getByRole('button', { name: 'Turn off' }))
    const sure = await screen.findByRole('alertdialog', {
      name: 'Turn off two-factor authentication?',
    })
    await user.click(within(sure).getByRole('button', { name: 'Turn off' }))
    await confirmPassword(user)
    expect(await screen.findByText('Two-factor authentication is off.')).toBeInTheDocument()
    expect(server.lines.filter((l) => l === 'DELETE /user/two-factor-authentication')).toHaveLength(
      2,
    )
  })

  it('sessions: sign out one, then the others after the password', async () => {
    const server = fakeAuth()
    server.sessions = [
      ...server.sessions,
      { ...server.sessions[1], handle: 'h-tablet', userAgent: 'Chrome on Android', ip: null },
    ]
    await open(server)
    const user = userEvent.setup()
    const list = await screen.findByRole('list', { name: 'Browser sessions' })
    expect(within(list).getByText('This browser')).toBeInTheDocument()
    await user.click(within(list).getByRole('button', { name: /^Sign out Safari on iPhone/ }))
    expect(await screen.findByText('That session was signed out.')).toBeInTheDocument()
    expect(server.lines).toContain('DELETE /user/sessions/h-phone')
    await user.click(screen.getByRole('button', { name: 'Sign out other sessions' }))
    await confirmPassword(user)
    await waitFor(() => expect(screen.queryByText('Chrome on Android')).toBeNull())
  })

  it('tokens: the new secret is shown once; revoke asks first', async () => {
    const server = fakeAuth()
    server.confirmed = true
    await open(server)
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText(/^Token name/), 'Deploy')
    await user.click(screen.getByRole('button', { name: 'Create token' }))
    const created = await screen.findByDisplayValue('2|brand-new-secret')
    expect(created).toHaveAttribute('readonly')
    expect(server.bodies['POST /user/api-tokens']).toEqual({ name: 'Deploy' })
    await user.click(screen.getByRole('button', { name: 'Revoke CI' }))
    const sure = await screen.findByRole('alertdialog', { name: 'Revoke CI?' })
    expect(within(sure).getByRole('button', { name: 'Cancel' })).toHaveFocus()
    await user.click(within(sure).getByRole('button', { name: 'Revoke' }))
    expect(await screen.findByText('The token was revoked.')).toBeInTheDocument()
    expect(server.lines).toContain('DELETE /user/api-tokens/tok-1')
  })

  it('passkeys: removing the last sign-in method is refused with the reason', async () => {
    const server = fakeAuth()
    await open(server)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Remove Laptop' }))
    const sure = await screen.findByRole('alertdialog', { name: 'Remove Laptop?' })
    await user.click(within(sure).getByRole('button', { name: 'Remove' }))
    const alert = await screen.findByText(/sign-in method|way to sign in/i)
    expect(alert.closest('[data-sv-part="account-error"]')).not.toBeNull()
    // No WebAuthn JSON helpers in jsdom: adding is not offered, and the page says why.
    expect(screen.getByText('This browser cannot create passkeys.')).toBeInTheDocument()
  })

  it('passkeys: adding one asks for the password, then the device; a closed prompt adds nothing', async () => {
    const parse = vi.fn((options: unknown) => ({ parsed: options }))
    let refuse = false
    const create = vi.fn(async () => {
      if (refuse) throw new DOMException('closed', 'NotAllowedError')
      return { toJSON: () => ({ id: 'cred-1', type: 'public-key' }) }
    })
    vi.stubGlobal('PublicKeyCredential', { parseCreationOptionsFromJSON: parse })
    Object.defineProperty(navigator, 'credentials', { value: { create }, configurable: true })
    try {
      const server = fakeAuth()
      await open(server)
      const user = userEvent.setup()
      await user.click(await screen.findByRole('button', { name: 'Add a passkey' }))
      await confirmPassword(user)
      expect(await screen.findByText('The passkey was added.')).toBeInTheDocument()
      expect(await screen.findByText('Phone')).toBeInTheDocument()
      expect(parse).toHaveBeenCalledWith({ challenge: 'Y2hhbGxlbmdl', rp: { name: 'Northwind' } })
      expect(create).toHaveBeenCalledWith({
        publicKey: { parsed: { challenge: 'Y2hhbGxlbmdl', rp: { name: 'Northwind' } } },
      })
      expect(server.bodies['POST /user/passkeys']).toEqual({
        response: { id: 'cred-1', type: 'public-key' },
      })

      refuse = true
      await user.click(screen.getByRole('button', { name: 'Add a passkey' }))
      expect(await screen.findByText('No passkey was added.')).toBeInTheDocument()
      expect(server.lines.filter((l) => l === 'POST /user/passkeys')).toHaveLength(1)
    } finally {
      vi.unstubAllGlobals()
      Reflect.deleteProperty(navigator, 'credentials')
    }
  })

  it('two-factor on: new recovery codes after "are you sure?", copied with one press', async () => {
    const writeText = vi.fn(async () => undefined)
    try {
      const server = fakeAuth()
      server.twoFactor = true
      server.confirmed = true
      await open(server)
      const user = userEvent.setup()
      // After setup(): user-event puts in its own clipboard stub.
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
      await user.click(await screen.findByRole('button', { name: 'New recovery codes' }))
      const sure = await screen.findByRole('alertdialog', { name: 'Replace your recovery codes?' })
      await user.click(within(sure).getByRole('button', { name: 'New recovery codes' }))
      const list = await screen.findByRole('list', { name: 'Recovery codes' })
      expect(list).toHaveTextContent('eeee-ffff')
      await user.click(screen.getByRole('button', { name: 'Copy' }))
      expect(writeText).toHaveBeenCalledWith('eeee-ffff')
      expect(await screen.findByText('Copied.')).toBeInTheDocument()
    } finally {
      Reflect.deleteProperty(navigator, 'clipboard')
    }
  })

  it('an auth without a features report still shows the sections', async () => {
    const server = fakeAuth()
    server.features = undefined
    await open(server)
    expect(await screen.findByRole('heading', { name: 'API tokens' })).toBeInTheDocument()
  })
})

describe('the app without auth', () => {
  it('keeps the plain theme choice and draws no user menu', async () => {
    const server = fakeAuth()
    render(<StrutvaneApp apiUrl="/api" appName="Northwind" fetch={server.fetch} auth={false} />)
    expect(await screen.findByLabelText('Theme')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /account menu$/i })).toBeNull()
  })
})
