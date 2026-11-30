/**
 * `<ResetPassword>`: choose a new password with the mailed link (`/reset-password/:token`), the
 * address `@strutvane/auth` mails and the email-verification screen's `set-password` outcome links
 * to. It works whether or not someone is signed in: the link proves the mailbox, not a session.
 *
 * New password + confirmation; the button sends `POST {auth}/reset-password` with `{ token,
 * password }` in the JSON body (CSRF header like every write). The two fields must match before
 * anything is sent. The password rules are auth's (length from its config, a breach check), so
 * they come from the problem's `issues` on `password` and are shown on that field.
 *
 * Outcomes:
 * - 204 → `onDone()`: auth has signed the account out everywhere, so the app shows sign-in with a
 *   "password changed, sign in again" note;
 * - 422 `invalid_token` (wrong, used or expired link) → the form goes away and a message links to
 *   the forgot-password screen for a new link;
 * - 422 `weak_password` / `validation_failed` → the issues, on the password field;
 * - 429 → the server's wait; 404 → password reset is switched off; 5xx / offline → the standard
 *   messages. The form stays for another try.
 * Both fields are cleared after every failure, so no password lingers in the page.
 *
 * The token stays out of sight: it is never rendered, never put in the page title, never logged,
 * and the request is sent with a referrer policy that keeps the page's address (which holds it) out
 * of the API's logs (see `SessionClient.resetPassword`).
 *
 * @module
 */
import { type FormEvent, type ReactElement, useEffect, useId, useRef, useState } from 'react'
import { formatMessage, type MessageCatalog } from '../core/messages.ts'
import { isApiProblemError, problemBannerText, problemIssues } from '../core/problems.ts'
import type { SessionClient } from '../core/session-client.ts'
import { useShellSlots, useSkins } from './design-hooks.ts'
import { FORGOT_PASSWORD_PATH } from './ForgotPassword.tsx'
import { Link } from './router.tsx'

/** The client-side route of the mailed reset link. */
export const RESET_PASSWORD_PATH = '/reset-password/:token'

/** Props of {@link ResetPassword}. */
export interface ResetPasswordProps {
  /** Only `resetPassword` is used, so a custom client needs nothing else. */
  readonly session: Pick<SessionClient, 'resetPassword'>
  /** The token from the link's last path segment. */
  readonly token: string
  readonly appName: string
  readonly messages: MessageCatalog
  readonly locale?: string
  /** After the password was changed (every session of the account has ended). */
  readonly onDone: () => void
  /** Where "Ask for a new link" goes. Default {@link FORGOT_PASSWORD_PATH}. */
  readonly forgotPasswordPath?: string
}

/** The message for one password issue: the UI's catalog first, then the server's own text. */
function issueText(
  messages: MessageCatalog,
  locale: string,
  issue: { readonly code: string; readonly message: string },
): string {
  const key = `ui.resetPassword.issue.${issue.code}`
  return Object.hasOwn(messages, key) ? formatMessage(messages, key, {}, locale) : issue.message
}

/** The "choose a new password" screen, in the design's `AuthLayout`. */
export function ResetPassword(props: ResetPasswordProps): ReactElement {
  const { AuthLayout } = useShellSlots()
  const { Field, Input, Button, Alert } = useSkins()
  const locale = props.locale ?? 'en'
  const t = (key: string, params: Record<string, string | number> = {}) =>
    formatMessage(props.messages, key, params, locale)
  const id = useId()
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)
  const [invalidLink, setInvalidLink] = useState(false)
  const [passwordError, setPasswordError] = useState<string | undefined>()
  const [confirmError, setConfirmError] = useState<string | undefined>()
  const [error, setError] = useState<string | undefined>()
  // Bumped on every submit, so the same error twice in a row still moves focus.
  const [attempt, setAttempt] = useState(0)

  // A field error is not in a live region: move focus to the field, so it is read out (WCAG 3.3.1).
  useEffect(() => {
    if (confirmError) document.getElementById(`${id}-confirm`)?.focus()
    else if (passwordError) document.getElementById(`${id}-password`)?.focus()
    void attempt
  }, [id, passwordError, confirmError, attempt])

  const fail = (failure: unknown) => {
    if (!isApiProblemError(failure)) {
      setError(t('ui.problem.network'))
      return
    }
    const { problem } = failure
    if (problem.code === 'invalid_token') setInvalidLink(true)
    else if (problem.status === 422) {
      const issues = problemIssues(problem)
      const onPassword = issues.filter((i) => i.path[0] === 'password')
      const elsewhere = issues.filter((i) => i.path[0] !== 'password')
      if (onPassword.length > 0)
        setPasswordError(
          [...new Set(onPassword.map((i) => issueText(props.messages, locale, i)))].join(' '),
        )
      // No issue on the password field (or only on others): still say the password was refused.
      if (onPassword.length === 0 || elsewhere.length > 0)
        setError(
          elsewhere.length > 0
            ? [...new Set(elsewhere.map((i) => i.message))].join(' ')
            : t('ui.resetPassword.rejected'),
        )
    } else if (problem.status === 429) {
      const retry = Number((problem as { retryAfter?: unknown }).retryAfter)
      setError(t('ui.app.tooManyAttempts', { seconds: Number.isFinite(retry) ? retry : 60 }))
    } else if (problem.status === 404) setError(t('ui.forgotPassword.unavailable'))
    else setError(problemBannerText(problem, props.messages, locale))
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (inFlight.current) return
    setAttempt((n) => n + 1)
    setError(undefined)
    setPasswordError(undefined)
    setConfirmError(undefined)
    if (password !== confirmation) {
      setConfirmError(t('ui.resetPassword.mismatch'))
      return
    }
    inFlight.current = true
    setBusy(true)
    let done = false
    try {
      await props.session.resetPassword({ token: props.token, password })
      done = true
    } catch (failure) {
      fail(failure)
    } finally {
      inFlight.current = false
      setBusy(false)
      setPassword('')
      setConfirmation('')
    }
    if (done) props.onDone()
  }

  const headingId = `${id}-heading`
  const passwordErrorId = `${id}-password-error`
  const confirmErrorId = `${id}-confirm-error`
  return (
    <main id="sv-main" aria-labelledby={headingId}>
      <AuthLayout appName={props.appName}>
        <h1 id={headingId}>{t('ui.resetPassword.title')}</h1>
        {invalidLink ? (
          <div data-sv-part="reset-password">
            <Alert tone="danger" role="alert">
              {t('ui.resetPassword.invalidLink')}
            </Alert>
            <p>
              <Link to={props.forgotPasswordPath ?? FORGOT_PASSWORD_PATH}>
                {t('ui.resetPassword.requestNew')}
              </Link>
            </p>
          </div>
        ) : (
          <form onSubmit={(e) => void submit(e)} noValidate data-sv-part="reset-password">
            <Field
              label={t('ui.resetPassword.password')}
              htmlFor={`${id}-password`}
              required={false}
              {...(passwordError ? { error: passwordError, errorId: passwordErrorId } : {})}
            >
              <Input
                id={`${id}-password`}
                type="password"
                name="password"
                autoComplete="new-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                aria-invalid={passwordError ? true : undefined}
                aria-describedby={passwordError ? passwordErrorId : undefined}
              />
            </Field>
            <Field
              label={t('ui.resetPassword.confirm')}
              htmlFor={`${id}-confirm`}
              required={false}
              {...(confirmError ? { error: confirmError, errorId: confirmErrorId } : {})}
            >
              <Input
                id={`${id}-confirm`}
                type="password"
                name="password_confirmation"
                autoComplete="new-password"
                required
                value={confirmation}
                onChange={(e) => setConfirmation(e.target.value)}
                aria-invalid={confirmError ? true : undefined}
                aria-describedby={confirmError ? confirmErrorId : undefined}
              />
            </Field>
            <p role="alert" aria-live="assertive" data-sv-part="form-error">
              {error ?? ''}
            </p>
            <Button
              type="submit"
              variant="primary"
              disabled={busy || password === '' || confirmation === ''}
            >
              {busy ? t('ui.resetPassword.saving') : t('ui.resetPassword.submit')}
            </Button>
          </form>
        )}
      </AuthLayout>
    </main>
  )
}
