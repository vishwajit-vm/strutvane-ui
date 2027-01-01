/**
 * Security page, "Two-factor authentication": set it up, see the recovery codes once, get new
 * ones, or turn it off, against auth's routes:
 *
 * 1. "Set up" → `POST {auth}/user/two-factor-authentication` → `{ secret, otpauthUri }`: the QR
 *    code (drawn here, the key never leaves the page), the key as text for typing, and a link that
 *    opens an authenticator app on this device.
 * 2. The 6-digit code → `POST {auth}/user/confirmed-two-factor-authentication` → the recovery
 *    codes, shown once with Copy and "I have saved them". A wrong code (422 `invalid_code`) keeps
 *    the form and says so; the code field is cleared after every try.
 * 3. "New recovery codes" (`POST {auth}/user/two-factor-recovery-codes`) and "Turn off" (`DELETE
 *    {auth}/user/two-factor-authentication`) ask "are you sure?" first, and the password when
 *    auth wants a recent confirmation (423).
 *
 * Whether it is on comes from `GET {auth}/user` (`user.twoFactorEnabled`), asked again after each
 * change. The secret and the codes live only in this component's state and go when it does.
 *
 * @module
 */
import { type FormEvent, type ReactElement, useId, useRef, useState } from 'react'
import type { TwoFactorSetup } from '../../core/account-client.ts'
import { isApiProblemError } from '../../core/problems.ts'
import { useStrutvane } from '../context.ts'
import { useSkins } from '../design-hooks.ts'
import { useSession } from '../session-context.ts'
import { useAccount } from './context.ts'
import { QrCode } from './QrCode.tsx'
import { ConfirmAction, CopyButton, failureText, Outcome } from './shared.tsx'

type Step =
  | { readonly kind: 'idle' }
  | { readonly kind: 'setup'; readonly setup: TwoFactorSetup }
  | { readonly kind: 'codes'; readonly codes: readonly string[] }

/** The "Two-factor authentication" section. */
export function TwoFactorSettings(props: { readonly onUnavailable: () => void }): ReactElement {
  const { Card, Badge, Button, Field, Input } = useSkins()
  const { t, locale, registry } = useStrutvane()
  const account = useAccount()
  const { withPasswordConfirmation } = useSession()
  const id = useId()
  const [step, setStep] = useState<Step>({ kind: 'idle' })
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)
  const [codeError, setCodeError] = useState<string | undefined>()
  const [error, setError] = useState<string | undefined>()
  const [done, setDone] = useState<string | undefined>()
  const [asking, setAsking] = useState<'disable' | 'regenerate' | undefined>()
  const enabled = account.state?.user.twoFactorEnabled === true

  /** Run one request at a time; report its failure in the section. */
  const run = async (action: () => Promise<void>) => {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError(undefined)
    setDone(undefined)
    try {
      await action()
    } catch (failure) {
      if (isApiProblemError(failure) && failure.problem.status === 404) props.onUnavailable()
      else setError(failureText(failure, t, registry.messages, locale))
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  const start = () =>
    run(async () => {
      const setup = await withPasswordConfirmation(() => account.client.enableTwoFactor())
      setStep({ kind: 'setup', setup })
    })

  const confirm = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const typed = code.replace(/\s+/g, '')
    setCode('')
    setCodeError(undefined)
    void run(async () => {
      try {
        const codes = await account.client.confirmTwoFactor(typed)
        setStep({ kind: 'codes', codes })
        await account.refresh()
      } catch (failure) {
        if (
          isApiProblemError(failure) &&
          (failure.problem.code === 'invalid_code' || failure.problem.code === 'validation_failed')
        ) {
          setCodeError(t('ui.app.twoFactor.invalidCode'))
          document.getElementById(`${id}-code`)?.focus()
          return
        }
        throw failure
      }
    })
  }

  const disable = () =>
    run(async () => {
      await withPasswordConfirmation(() => account.client.disableTwoFactor())
      setStep({ kind: 'idle' })
      await account.refresh()
      setDone(t('ui.security.twoFactor.disabled'))
    })

  const regenerate = () =>
    run(async () => {
      const codes = await withPasswordConfirmation(() => account.client.regenerateRecoveryCodes())
      setStep({ kind: 'codes', codes })
    })

  const titleId = `${id}-title`
  let content: ReactElement
  if (step.kind === 'setup') {
    const { secret, otpauthUri } = step.setup
    const errorId = `${id}-code-error`
    content = (
      <div data-sv-part="two-factor-setup">
        <p>{t('ui.security.twoFactor.scan')}</p>
        <QrCode value={otpauthUri} label={t('ui.security.twoFactor.qr')} />
        <p>
          {t('ui.security.twoFactor.key')}:{' '}
          <code data-sv-part="two-factor-key">{secret.replace(/(.{4})(?=.)/g, '$1 ')}</code>{' '}
          <CopyButton text={secret} t={t} />
        </p>
        <p>
          <a href={otpauthUri} data-sv-part="two-factor-open-app">
            {t('ui.security.twoFactor.openApp')}
          </a>
        </p>
        <form onSubmit={confirm} noValidate>
          <Field
            label={t('ui.security.twoFactor.code')}
            htmlFor={`${id}-code`}
            required
            {...(codeError ? { error: codeError, errorId } : {})}
          >
            <Input
              id={`${id}-code`}
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              required
              aria-required
              value={code}
              onChange={(e) => setCode(e.target.value)}
              aria-invalid={codeError ? true : undefined}
              aria-describedby={codeError ? errorId : undefined}
            />
          </Field>
          <Button type="submit" variant="primary" disabled={busy || code.trim() === ''}>
            {busy ? t('ui.security.twoFactor.confirming') : t('ui.security.twoFactor.confirm')}
          </Button>{' '}
          <Button type="button" variant="ghost" onClick={() => setStep({ kind: 'idle' })}>
            {t('ui.account.cancel')}
          </Button>
        </form>
      </div>
    )
  } else if (step.kind === 'codes') {
    content = (
      <div data-sv-part="recovery-codes">
        <h3 id={`${id}-codes`}>{t('ui.security.twoFactor.recoveryTitle')}</h3>
        <p>{t('ui.security.twoFactor.recoveryIntro')}</p>
        <ul data-sv-part="recovery-code-list" aria-labelledby={`${id}-codes`}>
          {step.codes.map((recovery) => (
            <li key={recovery}>
              <code>{recovery}</code>
            </li>
          ))}
        </ul>
        <CopyButton text={step.codes.join('\n')} t={t} />{' '}
        <Button
          variant="primary"
          onClick={() => {
            setStep({ kind: 'idle' })
            setDone(enabled ? t('ui.security.twoFactor.enabled') : undefined)
          }}
        >
          {t('ui.security.twoFactor.saved')}
        </Button>
      </div>
    )
  } else if (enabled) {
    content = (
      <>
        <p>{t('ui.security.twoFactor.introOn')}</p>
        <Button variant="secondary" disabled={busy} onClick={() => setAsking('regenerate')}>
          {t('ui.security.twoFactor.regenerate')}
        </Button>{' '}
        <Button variant="secondary" disabled={busy} onClick={() => setAsking('disable')}>
          {t('ui.security.twoFactor.disable')}
        </Button>
      </>
    )
  } else {
    content = (
      <>
        <p>{t('ui.security.twoFactor.introOff')}</p>
        <Button variant="primary" disabled={busy} onClick={() => void start()}>
          {busy ? t('ui.security.twoFactor.starting') : t('ui.security.twoFactor.enable')}
        </Button>
      </>
    )
  }

  return (
    <Card
      heading={
        <h2 id={titleId}>
          {t('ui.security.twoFactor.title')}{' '}
          <Badge tone={enabled ? 'success' : 'neutral'}>
            {enabled ? t('ui.security.twoFactor.on') : t('ui.security.twoFactor.off')}
          </Badge>
        </h2>
      }
      data-sv-part="security-two-factor"
    >
      {content}
      <Outcome error={error} done={done} />
      {asking ? (
        <ConfirmAction
          title={t(
            asking === 'disable'
              ? 'ui.security.twoFactor.disableTitle'
              : 'ui.security.twoFactor.regenerateTitle',
          )}
          description={t(
            asking === 'disable'
              ? 'ui.security.twoFactor.disableDescription'
              : 'ui.security.twoFactor.regenerateDescription',
          )}
          confirmLabel={t(
            asking === 'disable'
              ? 'ui.security.twoFactor.disable'
              : 'ui.security.twoFactor.regenerate',
          )}
          cancelLabel={t('ui.account.cancel')}
          busy={busy}
          onCancel={() => setAsking(undefined)}
          onConfirm={() => {
            // Close the question first: a password prompt may follow, and two modals must not
            // stack (focus goes back to the button that asked, then into the prompt).
            setAsking(undefined)
            void (asking === 'disable' ? disable() : regenerate())
          }}
        />
      ) : null}
    </Card>
  )
}
