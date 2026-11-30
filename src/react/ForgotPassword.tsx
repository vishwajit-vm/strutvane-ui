/**
 * `<ForgotPassword>`: ask for a password-reset link (`/forgot-password`, linked from sign-in).
 *
 * One email field; the button sends `POST {auth}/forgot-password` (with the CSRF header like every
 * write). The answer is ALWAYS the same "if an account exists, we sent a link" message, whether or
 * not the address has an account: `@strutvane/auth` answers both the same way (and does the lookup
 * after responding, so even the timing says nothing), and the screen must not undo that. Nothing on
 * the page after a success depends on the address typed: not the text, not the markup.
 *
 * Failures (the form stays, so the person can try again):
 * - 422 (a malformed address) → "enter a valid email address" on the field. This is about the
 *   address's FORMAT only, never about an account;
 * - 429 → the server's wait (`Retry-After`). Auth limits per address whether or not it has an
 *   account, so this does not reveal one either;
 * - 404 → password reset is switched off in this app;
 * - 5xx and offline → the standard messages (5xx details are never shown).
 *
 * @module
 */
import { type FormEvent, type ReactElement, useEffect, useId, useRef, useState } from 'react'
import { formatMessage, type MessageCatalog } from '../core/messages.ts'
import { isApiProblemError, problemBannerText } from '../core/problems.ts'
import type { SessionClient } from '../core/session-client.ts'
import { useShellSlots, useSkins } from './design-hooks.ts'
import { Link } from './router.tsx'

/** The client-side route of the "forgot your password?" screen. */
export const FORGOT_PASSWORD_PATH = '/forgot-password'

/** Props of {@link ForgotPassword}. */
export interface ForgotPasswordProps {
  /** Only `requestPasswordReset` is used, so a custom client needs nothing else. */
  readonly session: Pick<SessionClient, 'requestPasswordReset'>
  readonly appName: string
  readonly messages: MessageCatalog
  readonly locale?: string
  /** Where "Back to sign in" goes. Default `/` (the app shows sign-in when nobody is signed in). */
  readonly signInPath?: string
}

/** The "reset your password" request screen, in the design's `AuthLayout`. */
export function ForgotPassword(props: ForgotPasswordProps): ReactElement {
  const { AuthLayout } = useShellSlots()
  const { Field, Input, Button, Alert } = useSkins()
  const locale = props.locale ?? 'en'
  const t = (key: string, params: Record<string, string | number> = {}) =>
    formatMessage(props.messages, key, params, locale)
  const id = useId()
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)
  const [sent, setSent] = useState(false)
  const [fieldError, setFieldError] = useState<string | undefined>()
  const [error, setError] = useState<string | undefined>()

  // A field error is not in a live region: move focus to the field, so it is read out (WCAG 3.3.1).
  useEffect(() => {
    if (fieldError) document.getElementById(`${id}-email`)?.focus()
  }, [id, fieldError])

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError(undefined)
    setFieldError(undefined)
    try {
      await props.session.requestPasswordReset(email.trim())
      setSent(true)
    } catch (failure) {
      if (isApiProblemError(failure)) {
        const { problem } = failure
        if (problem.status === 422) setFieldError(t('ui.forgotPassword.invalidEmail'))
        else if (problem.status === 429) {
          const retry = Number((problem as { retryAfter?: unknown }).retryAfter)
          setError(t('ui.app.tooManyAttempts', { seconds: Number.isFinite(retry) ? retry : 60 }))
        } else if (problem.status === 404) setError(t('ui.forgotPassword.unavailable'))
        else setError(problemBannerText(problem, props.messages, locale))
      } else setError(t('ui.problem.network'))
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  const back = (
    <p>
      <Link to={props.signInPath ?? '/'}>{t('ui.forgotPassword.backToSignIn')}</Link>
    </p>
  )
  const headingId = `${id}-heading`
  const errorId = `${id}-email-error`
  return (
    <main id="sv-main" aria-labelledby={headingId}>
      <AuthLayout appName={props.appName}>
        <h1 id={headingId}>{t('ui.forgotPassword.title')}</h1>
        {sent ? (
          <div data-sv-part="forgot-password">
            <Alert tone="success" role="status">
              {t('ui.forgotPassword.sent')}
            </Alert>
            {back}
          </div>
        ) : (
          <form onSubmit={(e) => void submit(e)} noValidate data-sv-part="forgot-password">
            <p>{t('ui.forgotPassword.intro')}</p>
            <Field
              label={t('ui.app.email')}
              htmlFor={`${id}-email`}
              required={false}
              {...(fieldError ? { error: fieldError, errorId } : {})}
            >
              <Input
                id={`${id}-email`}
                type="email"
                name="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                aria-invalid={fieldError ? true : undefined}
                aria-describedby={fieldError ? errorId : undefined}
              />
            </Field>
            <p role="alert" aria-live="assertive" data-sv-part="form-error">
              {error ?? ''}
            </p>
            <Button type="submit" variant="primary" disabled={busy || email.trim() === ''}>
              {busy ? t('ui.forgotPassword.sending') : t('ui.forgotPassword.submit')}
            </Button>
            {back}
          </form>
        )}
      </AuthLayout>
    </main>
  )
}
