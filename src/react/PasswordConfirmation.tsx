/**
 * Step-up in the UI: `<PasswordConfirmDialog>` asks for the password and confirms it on the server
 * (`POST {auth}/user/confirm-password`); `usePasswordConfirmation()` wires it to
 * {@link withPasswordConfirmation}, so a sensitive action that answers
 * `password_confirmation_required` (creating a personal access token, registering a passkey) shows
 * the prompt and is retried once after the password is accepted.
 *
 * Behaviour:
 * - a wrong password (`invalid_credentials`) keeps the dialog open, clears the field and says so;
 *   the action is never retried on a refused confirmation;
 * - 429 shows the server's wait; any other failure shows the standard problem banner;
 * - one confirmation at a time: actions that ask while the dialog is open share it, and all of them
 *   continue (or are cancelled) together;
 * - Cancel or Escape cancels: the waiting actions reject with `PasswordConfirmationCancelledError`;
 * - unmounting while a confirmation is pending cancels it, so no action waits forever.
 *
 * @module
 */
import {
  type FormEvent,
  type ReactElement,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'
import { formatMessage, type MessageCatalog } from '../core/messages.ts'
import { isApiProblemError, problemBannerText } from '../core/problems.ts'
import type { SessionClient } from '../core/session-client.ts'
import { withPasswordConfirmation } from '../core/step-up.ts'
import { ModalDialog } from './Dialog.tsx'
import { useSkins } from './design-hooks.ts'

/** Props of {@link PasswordConfirmDialog}. */
export interface PasswordConfirmDialogProps {
  readonly session: Pick<SessionClient, 'confirmPassword'>
  readonly messages: MessageCatalog
  readonly locale?: string
  /** The server accepted the password. */
  readonly onConfirmed: () => void
  /** The person gave up (Cancel, Escape). */
  readonly onCancel: () => void
}

/** "Confirm your password": the password field, Confirm and Cancel. */
export function PasswordConfirmDialog(props: PasswordConfirmDialogProps): ReactElement {
  const { Field, Input, Button } = useSkins()
  const locale = props.locale ?? 'en'
  const t = (key: string, params: Record<string, string | number> = {}) =>
    formatMessage(props.messages, key, params, locale)
  const id = useId()
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)
  const [error, setError] = useState<string | undefined>()

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (inFlight.current || password === '') return
    inFlight.current = true
    setBusy(true)
    setError(undefined)
    try {
      await props.session.confirmPassword(password)
    } catch (failure) {
      setPassword('')
      if (isApiProblemError(failure)) {
        const { problem } = failure
        if (problem.code === 'invalid_credentials') setError(t('ui.confirmPassword.wrong'))
        else if (problem.status === 429) {
          const retry = Number((problem as { retryAfter?: unknown }).retryAfter)
          setError(t('ui.app.tooManyAttempts', { seconds: Number.isFinite(retry) ? retry : 60 }))
        } else setError(problemBannerText(problem, props.messages, locale))
      } else setError(t('ui.problem.network'))
      inFlight.current = false
      setBusy(false)
      return
    }
    props.onConfirmed()
  }

  return (
    <ModalDialog
      title={t('ui.confirmPassword.title')}
      description={t('ui.confirmPassword.description')}
      onClose={props.onCancel}
      size="sm"
    >
      <form onSubmit={(e) => void submit(e)} noValidate data-sv-part="confirm-password">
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
        <Button type="submit" variant="primary" disabled={busy || password === ''}>
          {busy ? t('ui.confirmPassword.confirming') : t('ui.confirmPassword.submit')}
        </Button>{' '}
        <Button type="button" variant="ghost" onClick={props.onCancel}>
          {t('ui.confirmPassword.cancel')}
        </Button>
      </form>
    </ModalDialog>
  )
}

/** Options of {@link usePasswordConfirmation}. */
export interface PasswordConfirmationOptions {
  readonly session: Pick<SessionClient, 'confirmPassword'>
  readonly messages: MessageCatalog
  readonly locale?: string
}

/** What {@link usePasswordConfirmation} returns. */
export interface PasswordConfirmation {
  /** Open the dialog; `true` once the password was accepted, `false` when cancelled. */
  readonly confirm: () => Promise<boolean>
  /** Run a sensitive action; ask for the password and retry once when the server wants it. */
  readonly withPasswordConfirmation: <T>(action: () => Promise<T>) => Promise<T>
  /** The dialog while it is open (render it inside the design), else `null`. */
  readonly dialog: ReactNode
}

/**
 * The password prompt for sensitive actions. Inside `<StrutvaneApp>`, use `useSession()` instead:
 * it returns the app's own `withPasswordConfirmation`.
 *
 * @example
 * ```tsx
 * const stepUp = usePasswordConfirmation({ session, messages: defaultMessages })
 * const create = () => stepUp.withPasswordConfirmation(() => session.createApiToken({ name: 'CI' }))
 * return <>{stepUp.dialog}<button onClick={() => void create()}>New token</button></>
 * ```
 */
export function usePasswordConfirmation(
  options: PasswordConfirmationOptions,
): PasswordConfirmation {
  const [open, setOpen] = useState(false)
  const waiting = useRef<((confirmed: boolean) => void)[]>([])
  const settle = useCallback((confirmed: boolean) => {
    setOpen(false)
    for (const resolve of waiting.current.splice(0)) resolve(confirmed)
  }, [])
  // Nobody may wait forever on a dialog that is gone.
  useEffect(
    () => () => {
      for (const resolve of waiting.current.splice(0)) resolve(false)
    },
    [],
  )
  const confirm = useCallback(
    () =>
      new Promise<boolean>((resolve) => {
        waiting.current.push(resolve)
        setOpen(true)
      }),
    [],
  )
  const run = useCallback(
    <T,>(action: () => Promise<T>): Promise<T> => withPasswordConfirmation(action, confirm),
    [confirm],
  )
  const { session, messages, locale } = options
  const dialog = open ? (
    <PasswordConfirmDialog
      session={session}
      messages={messages}
      {...(locale !== undefined ? { locale } : {})}
      onConfirmed={() => settle(true)}
      onCancel={() => settle(false)}
    />
  ) : null
  // `confirm` and `withPasswordConfirmation` are stable across renders; `dialog` is not.
  return { confirm, withPasswordConfirmation: run, dialog }
}
