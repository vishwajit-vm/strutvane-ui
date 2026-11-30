/**
 * `<VerifyEmail>`: the screen behind the mailed verification link
 * (`/email/verify/:id/:hash?expires&signature`, served by the app's UI).
 *
 * Opening the link only SHOWS this screen; the address is confirmed by a POST when the person
 * selects the button (`POST {auth}/email/verify/:id/:hash?expires&signature`, with the CSRF header
 * like every write). Why not on load: mail scanners and link previews open every link in a mail,
 * and for a never-verified account the confirmation also removes credentials set before it
 * (`@strutvane/auth` account recovery), so it must be the owner's deliberate act.
 *
 * Outcomes:
 * - `verified`: a confirmation and Continue (back into the app);
 * - `set-password`: the earlier password was removed, so the person chooses a new one
 *   (`/reset-password/:token`, the same address the auth engine's own page links to);
 * - 403 `invalid_signature` / 404 (verification off) → "not valid"; 403 `signature_expired` →
 *   "expired"; 429 → the server's wait; anything else → the standard problem banner. The button
 *   stays, so a failure caused by the network can be retried.
 *
 * @module
 */
import { type FormEvent, type ReactElement, useId, useRef, useState } from 'react'
import { formatMessage, type MessageCatalog } from '../core/messages.ts'
import { isApiProblemError, problemBannerText } from '../core/problems.ts'
import type {
  EmailVerificationLink,
  EmailVerificationResult,
  SessionClient,
} from '../core/session-client.ts'
import { useShellSlots, useSkins } from './design-hooks.ts'

/** The client-side route of the mailed link. */
export const VERIFY_EMAIL_PATH = '/email/verify/:id/:hash'

/** Props of {@link VerifyEmail}. */
export interface VerifyEmailProps {
  readonly session: Pick<SessionClient, 'verifyEmail'>
  readonly link: EmailVerificationLink
  readonly appName: string
  readonly messages: MessageCatalog
  readonly locale?: string
  /** After a confirmation: go into the app. */
  readonly onContinue: () => void
}

/** The "confirm your email address" screen, in the design's `AuthLayout`. */
export function VerifyEmail(props: VerifyEmailProps): ReactElement {
  const { AuthLayout } = useShellSlots()
  const { Button, Alert } = useSkins()
  const locale = props.locale ?? 'en'
  const t = (key: string, params: Record<string, string | number> = {}) =>
    formatMessage(props.messages, key, params, locale)
  const headingId = useId()
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)
  const [error, setError] = useState<string | undefined>()
  const [result, setResult] = useState<EmailVerificationResult | undefined>()

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError(undefined)
    try {
      setResult(await props.session.verifyEmail(props.link))
    } catch (failure) {
      if (isApiProblemError(failure)) {
        const { problem } = failure
        if (problem.code === 'signature_expired') setError(t('ui.verifyEmail.expired'))
        else if (problem.code === 'invalid_signature' || problem.status === 404)
          setError(t('ui.verifyEmail.invalid'))
        else if (problem.status === 429) {
          const retry = Number((problem as { retryAfter?: unknown }).retryAfter)
          setError(t('ui.app.tooManyAttempts', { seconds: Number.isFinite(retry) ? retry : 60 }))
        } else setError(problemBannerText(problem, props.messages, locale))
      } else setError(t('ui.problem.network'))
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  let body: ReactElement
  if (result?.status === 'verified')
    body = (
      <>
        <Alert tone="success" role="status">
          {t('ui.verifyEmail.verified')}
        </Alert>
        <Button variant="primary" onClick={props.onContinue}>
          {t('ui.verifyEmail.continue')}
        </Button>
      </>
    )
  else if (result?.status === 'set-password')
    body = (
      <>
        <Alert tone="success" role="status">
          {t('ui.verifyEmail.setPassword')}
        </Alert>
        <p>
          <a href={`/reset-password/${encodeURIComponent(result.token)}`} rel="noreferrer">
            {t('ui.verifyEmail.choosePassword')}
          </a>
        </p>
      </>
    )
  else
    body = (
      <form onSubmit={(e) => void submit(e)} data-sv-part="verify-email">
        <p>{t('ui.verifyEmail.intro')}</p>
        <p role="alert" aria-live="assertive" data-sv-part="form-error">
          {error ?? ''}
        </p>
        <Button type="submit" variant="primary" disabled={busy}>
          {busy ? t('ui.verifyEmail.verifying') : t('ui.verifyEmail.submit')}
        </Button>
      </form>
    )

  return (
    <main id="sv-main" aria-labelledby={headingId}>
      <AuthLayout appName={props.appName}>
        <h1 id={headingId}>{t('ui.verifyEmail.title')}</h1>
        {body}
      </AuthLayout>
    </main>
  )
}
