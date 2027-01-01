/**
 * Sign-in: the full screen (`<SignIn>`, in the design's `AuthLayout`) and "sign in again" over the
 * current screen (`<SignInDialog>`), sharing one form (`POST {api}/auth/sign-in`).
 *
 * - Labelled inputs with `autocomplete` hints (password managers work), a real `<form>` so Enter
 *   submits, and one live region for the outcome.
 * - Failures come from the server's problem: wrong credentials (401) are one message for unknown
 *   emails and wrong passwords alike; 429 shows the `Retry-After` wait; anything else the standard
 *   banner (5xx details are never shown). The password field is cleared after a failure.
 * - **Two-factor authentication:** for an account with 2FA on, auth answers the RIGHT password with
 *   401 `two_factor_required` (and a pending-sign-in cookie). That 401 is not "wrong password": the
 *   form moves to a second step that asks for the authenticator code, or a recovery code, and
 *   finishes with `POST {auth}/two-factor-challenge`. A wrong code keeps the step; an expired
 *   pending sign-in (401) goes back to the password. Telling a user with 2FA that their good
 *   password is wrong made people reset working passwords (ui#43).
 * - One attempt at a time: a second submit while the first is in flight is ignored.
 * - The full screen links to "Forgot your password?" when `forgotPasswordPath` is set
 *   (`<StrutvaneApp>` sets it while password reset is on). The dialog does not: leaving it would
 *   lose the draft it protects, and it already offers "Sign out".
 * - The dialog can't be dismissed: the session has ended, and the screen behind it is only kept so
 *   a draft survives. The person can still sign out (go to the full sign-in screen) instead.
 *
 * @module
 */
import {
  type FormEvent,
  type ReactElement,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'
import { formatMessage, type MessageCatalog } from '../core/messages.ts'
import { isApiProblemError, problemBannerText } from '../core/problems.ts'
import type {
  SessionActor,
  SessionClient,
  TwoFactorChallengeInput,
} from '../core/session-client.ts'
import { ModalDialog } from './Dialog.tsx'
import { useShellSlots, useSkins } from './design-hooks.ts'
import { Link } from './router.tsx'

/** Props of {@link SignInForm}. */
export interface SignInFormProps {
  /**
   * `signIn`, and `twoFactorChallenge` for accounts with two-factor authentication on. A custom
   * client without `twoFactorChallenge` still works for everyone else; for a 2FA account the form
   * then says it can't ask for the code instead of calling the password wrong.
   */
  readonly session: Pick<SessionClient, 'signIn' | 'twoFactorChallenge'>
  readonly messages: MessageCatalog
  readonly locale?: string
  /** A notice above the fields (e.g. "your session has ended"). */
  readonly notice?: string
  /** Prefill the email (sign in again as the same person). */
  readonly email?: string
  readonly onSignedIn: (actor: SessionActor) => void
  /** Content after the submit button (another action). */
  readonly extra?: ReactNode
}

/** The auth code of the 401 a correct password gets from an account with 2FA on. */
const TWO_FACTOR_REQUIRED = 'two_factor_required'

/** The server's `Retry-After` wait (seconds) on a 429 problem, or a minute when it sent none. */
function retryAfterOf(problem: object): number {
  const retry = Number((problem as { retryAfter?: unknown }).retryAfter)
  return Number.isFinite(retry) ? retry : 60
}

/**
 * The email + password fields, the submit button and the outcome message; after a correct password
 * for an account with two-factor authentication on, the code step instead.
 */
export function SignInForm(props: SignInFormProps): ReactElement {
  const { Field, Input, Button, Alert } = useSkins()
  const locale = props.locale ?? 'en'
  const t = (key: string, params: Record<string, string | number> = {}) =>
    formatMessage(props.messages, key, params, locale)
  const id = useId()
  const [email, setEmail] = useState(props.email ?? '')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)
  const [error, setError] = useState<string | undefined>()
  // The second step: `undefined` while asking for the password.
  const [factor, setFactor] = useState<'totp' | 'recovery-code' | undefined>()
  const [code, setCode] = useState('')
  // Called on the client object (never detached), so a class-based custom client keeps `this`.
  const canChallenge = typeof props.session.twoFactorChallenge === 'function'
  const codeInput = useRef<HTMLInputElement>(null)
  // The code field replaces the password field (and the label changes with the factor): move
  // focus to it, so keyboard and screen-reader users land where they type next.
  useEffect(() => {
    if (factor !== undefined) codeInput.current?.focus()
  }, [factor])

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError(undefined)
    try {
      props.onSignedIn(await props.session.signIn(email.trim(), password))
    } catch (failure) {
      setPassword('')
      if (isApiProblemError(failure)) {
        const { problem } = failure
        // Checked before the generic 401: the password was RIGHT, a second factor is missing.
        if (problem.status === 401 && problem.code === TWO_FACTOR_REQUIRED) {
          if (canChallenge) {
            setCode('')
            setFactor('totp')
          } else setError(t('ui.app.twoFactor.unsupported'))
        } else if (problem.status === 401) setError(t('ui.app.invalidCredentials'))
        else if (problem.status === 429)
          setError(t('ui.app.tooManyAttempts', { seconds: retryAfterOf(problem) }))
        else setError(problemBannerText(problem, props.messages, locale))
      } else setError(t('ui.problem.network'))
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  const backToPassword = (message?: string) => {
    setFactor(undefined)
    setCode('')
    setError(message)
  }

  const verify = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const challenge = props.session.twoFactorChallenge
    if (inFlight.current || challenge === undefined || factor === undefined) return
    inFlight.current = true
    setBusy(true)
    setError(undefined)
    // Authenticator apps show "123 456": spaces are never part of a code.
    const typed = code.replace(/\s+/g, '')
    const input: TwoFactorChallengeInput =
      factor === 'totp' ? { code: typed } : { recoveryCode: typed }
    try {
      props.onSignedIn(await challenge.call(props.session, input))
    } catch (failure) {
      setCode('')
      if (isApiProblemError(failure)) {
        const { problem } = failure
        // No pending sign-in any more (it expired, or the cookie is gone): start again.
        if (problem.status === 401) backToPassword(t('ui.app.twoFactor.expired'))
        // 422 `invalid_code`, or `validation_failed` for an empty or malformed code.
        else if (problem.status === 422) setError(t('ui.app.twoFactor.invalidCode'))
        else if (problem.status === 429)
          setError(t('ui.app.tooManyAttempts', { seconds: retryAfterOf(problem) }))
        else setError(problemBannerText(problem, props.messages, locale))
      } else setError(t('ui.problem.network'))
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  if (factor !== undefined) {
    const totp = factor === 'totp'
    return (
      <form onSubmit={(e) => void verify(e)} noValidate data-sv-part="two-factor-challenge">
        <Alert tone="info" role="status">
          {t(totp ? 'ui.app.twoFactor.codeIntro' : 'ui.app.twoFactor.recoveryIntro')}
        </Alert>
        <Field
          label={t(totp ? 'ui.app.twoFactor.code' : 'ui.app.twoFactor.recoveryCode')}
          htmlFor={`${id}-code`}
          required={false}
        >
          <Input
            ref={codeInput}
            id={`${id}-code`}
            type="text"
            name={totp ? 'code' : 'recoveryCode'}
            autoComplete={totp ? 'one-time-code' : 'off'}
            {...(totp ? { inputMode: 'numeric' as const } : {})}
            autoCapitalize="off"
            spellCheck={false}
            required
            value={code}
            onChange={(e) => setCode(e.target.value)}
            aria-invalid={error ? true : undefined}
          />
        </Field>
        <p role="alert" aria-live="assertive" data-sv-part="form-error">
          {error ?? ''}
        </p>
        <Button type="submit" variant="primary" disabled={busy || code.trim() === ''}>
          {busy ? t('ui.app.twoFactor.verifying') : t('ui.app.twoFactor.submit')}
        </Button>
        <Button
          type="button"
          variant="ghost"
          disabled={busy}
          onClick={() => {
            setCode('')
            setError(undefined)
            setFactor(totp ? 'recovery-code' : 'totp')
          }}
        >
          {t(totp ? 'ui.app.twoFactor.useRecovery' : 'ui.app.twoFactor.useCode')}
        </Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={() => backToPassword()}>
          {t('ui.app.twoFactor.back')}
        </Button>
        {props.extra}
      </form>
    )
  }

  return (
    <form onSubmit={(e) => void submit(e)} noValidate data-sv-part="sign-in">
      {props.notice ? (
        <Alert tone="info" role="status">
          {props.notice}
        </Alert>
      ) : null}
      <Field label={t('ui.app.email')} htmlFor={`${id}-email`} required={false}>
        <Input
          id={`${id}-email`}
          type="email"
          name="email"
          autoComplete="username"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          aria-invalid={error ? true : undefined}
        />
      </Field>
      <Field label={t('ui.app.password')} htmlFor={`${id}-password`} required={false}>
        <Input
          id={`${id}-password`}
          type="password"
          name="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          aria-invalid={error ? true : undefined}
        />
      </Field>
      <p role="alert" aria-live="assertive" data-sv-part="form-error">
        {error ?? ''}
      </p>
      <Button type="submit" variant="primary" disabled={busy || email === '' || password === ''}>
        {busy ? t('ui.app.signingIn') : t('ui.app.signIn')}
      </Button>
      {props.extra}
    </form>
  )
}

/** Props of {@link SignIn}. */
export interface SignInProps extends Omit<SignInFormProps, 'extra'> {
  readonly appName: string
  /** Show a "Forgot your password?" link to this path (e.g. `/forgot-password`). */
  readonly forgotPasswordPath?: string
}

/** The full sign-in screen, in the design's `AuthLayout`. */
export function SignIn(props: SignInProps): ReactElement {
  const { AuthLayout } = useShellSlots()
  const headingId = useId()
  const t = (key: string, params: Record<string, string> = {}) =>
    formatMessage(props.messages, key, params, props.locale ?? 'en')
  const { forgotPasswordPath, ...form } = props
  return (
    <main id="sv-main" aria-labelledby={headingId}>
      <AuthLayout appName={props.appName}>
        <h1 id={headingId}>{t('ui.app.signInTitle', { app: props.appName })}</h1>
        <SignInForm
          {...form}
          {...(forgotPasswordPath !== undefined
            ? {
                extra: (
                  <p data-sv-part="forgot-password-link">
                    <Link to={forgotPasswordPath}>{t('ui.forgotPassword.link')}</Link>
                  </p>
                ),
              }
            : {})}
        />
      </AuthLayout>
    </main>
  )
}

/** Props of {@link SignInDialog}. */
export interface SignInDialogProps extends Omit<SignInFormProps, 'extra' | 'notice'> {
  /** Leave instead: show the full sign-in screen (drafts are lost). */
  readonly onSignOut: () => void
}

/** "Sign in again" over the current screen, so a form keeps its draft (ui audit item 3). */
export function SignInDialog(props: SignInDialogProps): ReactElement {
  const { Button } = useSkins()
  const t = (key: string) => formatMessage(props.messages, key, {}, props.locale ?? 'en')
  return (
    <ModalDialog
      title={t('ui.app.signInAgainTitle')}
      description={t('ui.app.sessionExpired')}
      dismissible={false}
      onClose={() => undefined}
    >
      <SignInForm
        {...props}
        extra={
          <Button variant="ghost" onClick={props.onSignOut}>
            {t('ui.app.signOut')}
          </Button>
        }
      />
    </ModalDialog>
  )
}
