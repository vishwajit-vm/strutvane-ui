/**
 * Security page, "Password": change the password (`PUT {auth}/user/password`, `{ current,
 * password }`).
 *
 * - The new password is typed twice; a mismatch is caught here before anything is sent.
 * - A wrong current password (422 with an issue on `current`, or `invalid_credentials`) is said on
 *   that field; a refused new password (422 `weak_password` / `validation_failed` with issues on
 *   `password`) uses the same words as the reset-password screen; 429 says how long to wait.
 * - An account without a password yet (passkey-only) has no current password: auth then asks for
 *   a recent confirmation (423), which the app's password prompt handles.
 * - Every field is cleared after every attempt, so no password lingers in the page. One
 *   submission at a time.
 * - Auth ends every other session and personal access token on success: the lists on the page
 *   are asked for again.
 *
 * @module
 */
import { useQueryClient } from '@tanstack/react-query'
import { type FormEvent, type ReactElement, useEffect, useId, useRef, useState } from 'react'
import { passwordIssueText } from '../../core/password-issues.ts'
import { isApiProblemError, problemIssues } from '../../core/problems.ts'
import { useStrutvane } from '../context.ts'
import { useSkins } from '../design-hooks.ts'
import { useSession } from '../session-context.ts'
import { useAccount } from './context.ts'
import { failureText, Outcome } from './shared.tsx'

/** The "Password" section. */
export function PasswordSettings(): ReactElement {
  const { Card, Field, Input, Button } = useSkins()
  const { t, locale, registry } = useStrutvane()
  const { client } = useAccount()
  const { withPasswordConfirmation } = useSession()
  const queryClient = useQueryClient()
  const id = useId()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)
  const [errors, setErrors] = useState<{
    current?: string
    password?: string
    confirm?: string
  }>({})
  const [error, setError] = useState<string | undefined>()
  const [done, setDone] = useState<string | undefined>()
  const [attempt, setAttempt] = useState(0)

  // A field error is not in a live region: move focus to the first field in error (WCAG 3.3.1).
  useEffect(() => {
    void attempt
    const first = errors.current
      ? 'current'
      : errors.password
        ? 'password'
        : errors.confirm
          ? 'confirm'
          : undefined
    if (first) document.getElementById(`${id}-${first}`)?.focus()
  }, [id, errors, attempt])

  const clear = () => {
    setCurrent('')
    setNext('')
    setConfirmation('')
  }

  const fail = (failure: unknown) => {
    if (isApiProblemError(failure) && failure.problem.status === 422) {
      const { problem } = failure
      const issues = problemIssues(problem)
      const onCurrent =
        issues.some((i) => i.path[0] === 'current') || problem.code === 'invalid_credentials'
      const onPassword = issues.filter((i) => i.path[0] === 'password')
      const found = {
        ...(onCurrent ? { current: t('ui.security.password.wrong') } : {}),
        ...(onPassword.length > 0
          ? {
              password: [
                ...new Set(onPassword.map((i) => passwordIssueText(registry.messages, locale, i))),
              ].join(' '),
            }
          : problem.code === 'weak_password'
            ? { password: t('ui.resetPassword.rejected') }
            : {}),
      }
      if (Object.keys(found).length > 0) {
        setErrors(found)
        return
      }
    }
    setError(failureText(failure, t, registry.messages, locale))
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (inFlight.current) return
    setAttempt((n) => n + 1)
    setErrors({})
    setError(undefined)
    setDone(undefined)
    if (next !== confirmation) {
      setErrors({ confirm: t('ui.resetPassword.mismatch') })
      setNext('')
      setConfirmation('')
      return
    }
    inFlight.current = true
    setBusy(true)
    const input = { ...(current !== '' ? { current } : {}), password: next }
    clear()
    try {
      await withPasswordConfirmation(() => client.changePassword(input))
      setDone(t('ui.security.password.changed'))
      // Other sessions and every personal access token were ended by auth.
      void queryClient.invalidateQueries({ queryKey: ['strutvane', 'account'] })
    } catch (failure) {
      fail(failure)
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  const field = (
    name: 'current' | 'password' | 'confirm',
    label: string,
    value: string,
    set: (v: string) => void,
    autoComplete: string,
  ) => {
    const message = errors[name]
    const errorId = `${id}-${name}-error`
    return (
      <Field
        label={label}
        htmlFor={`${id}-${name}`}
        required={name !== 'current'}
        {...(message ? { error: message, errorId } : {})}
      >
        <Input
          id={`${id}-${name}`}
          type="password"
          name={name}
          autoComplete={autoComplete}
          value={value}
          onChange={(e) => set(e.target.value)}
          aria-invalid={message ? true : undefined}
          aria-describedby={message ? errorId : undefined}
          {...(name !== 'current' ? { required: true, 'aria-required': true } : {})}
        />
      </Field>
    )
  }

  const titleId = `${id}-title`
  return (
    <Card
      heading={<h2 id={titleId}>{t('ui.security.password.title')}</h2>}
      data-sv-part="security-password"
    >
      <p>{t('ui.security.password.intro')}</p>
      <form onSubmit={(e) => void submit(e)} noValidate aria-labelledby={titleId}>
        {field(
          'current',
          t('ui.security.password.current'),
          current,
          setCurrent,
          'current-password',
        )}
        {field('password', t('ui.security.password.new'), next, setNext, 'new-password')}
        {field(
          'confirm',
          t('ui.security.password.confirm'),
          confirmation,
          setConfirmation,
          'new-password',
        )}
        <Button
          type="submit"
          variant="primary"
          disabled={busy || next === '' || confirmation === ''}
        >
          {busy ? t('ui.security.password.saving') : t('ui.security.password.submit')}
        </Button>
      </form>
      <Outcome error={error} done={done} />
    </Card>
  )
}
