/**
 * Small pieces the account screens share: turning an auth failure into words, a "what happened"
 * line for each section, a confirmation dialog, a copy button and date formatting.
 *
 * @module
 */
import { type UseQueryResult, useQuery } from '@tanstack/react-query'
import { type ReactElement, type ReactNode, useEffect, useRef, useState } from 'react'
import type { AccountFeatures } from '../../core/account-client.ts'
import type { MessageCatalog } from '../../core/messages.ts'
import { isApiProblemError, problemBannerText } from '../../core/problems.ts'
import { isPasswordConfirmationCancelled } from '../../core/step-up.ts'
import { useStrutvane } from '../context.ts'
import { ModalDialog } from '../Dialog.tsx'
import { useSkins } from '../design-hooks.ts'
import { useSession } from '../session-context.ts'
import { useAccount } from './context.ts'

/** Translate a message key (the app's catalog and locale). */
export type Translate = (key: string, params?: Record<string, string | number>) => string

/**
 * The words for a failed account action, or `undefined` when there is nothing to say (the person
 * cancelled the password prompt: nothing changed and they know why).
 *
 * 429 says how long to wait; 404 means the feature is off in this app; everything else is the
 * standard problem text (the catalog's words for the code, never a raw 5xx detail).
 */
export function failureText(
  failure: unknown,
  t: Translate,
  messages: MessageCatalog,
  locale: string,
): string | undefined {
  if (isPasswordConfirmationCancelled(failure)) return undefined
  if (!isApiProblemError(failure)) return t('ui.problem.network')
  const { problem } = failure
  if (problem.status === 429) {
    const retry = Number((problem as { retryAfter?: unknown }).retryAfter)
    return t('ui.app.tooManyAttempts', { seconds: Number.isFinite(retry) ? retry : 60 })
  }
  if (problem.status === 404) return t('ui.account.notAvailable')
  return problemBannerText(problem, messages, locale)
}

/** Whether `failure` is a 404: the feature is switched off (its routes don't exist). */
export const isNotFound = (failure: unknown): boolean =>
  isApiProblemError(failure) && failure.problem.status === 404

/** A date and time in the viewer's locale (auth's timestamps are milliseconds since 1970). */
export function formatTime(ms: number, locale: string): string {
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(ms)
  } catch {
    return new Date(ms).toISOString()
  }
}

/**
 * One section's result line: an error in an alert, or a success in a status, always present in
 * the page so screen readers announce changes to it.
 */
export function Outcome(props: {
  readonly error?: string | undefined
  readonly done?: string | undefined
}): ReactElement {
  const { Alert } = useSkins()
  if (props.error)
    return (
      <Alert tone="danger" role="alert" data-sv-part="account-error">
        {props.error}
      </Alert>
    )
  return (
    <p role="status" data-sv-part="account-status">
      {props.done ?? ''}
    </p>
  )
}

/** "Are you sure?": Cancel (focused first) and the action. */
export function ConfirmAction(props: {
  readonly title: string
  readonly description: string
  readonly confirmLabel: string
  readonly cancelLabel: string
  readonly busy: boolean
  readonly onConfirm: () => void
  readonly onCancel: () => void
}): ReactElement {
  const { Button } = useSkins()
  const cancel = useRef<HTMLButtonElement>(null)
  return (
    <ModalDialog
      role="alertdialog"
      title={props.title}
      description={props.description}
      onClose={props.onCancel}
      initialFocus={cancel}
      size="sm"
      footer={
        <>
          <Button ref={cancel} variant="ghost" onClick={props.onCancel}>
            {props.cancelLabel}
          </Button>
          <Button variant="danger" disabled={props.busy} onClick={props.onConfirm}>
            {props.confirmLabel}
          </Button>
        </>
      }
    />
  )
}

/**
 * Copy `text` to the clipboard, then say so. Rendered only where the browser offers the
 * Clipboard API (a secure context); elsewhere the text is still on screen to select.
 */
export function CopyButton(props: {
  readonly text: string
  readonly t: Translate
  readonly label?: string
}): ReactNode {
  const { Button } = useSkins()
  const [copied, setCopied] = useState(false)
  const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard
  if (!clipboard) return null
  return (
    <>
      <Button
        variant="secondary"
        size="sm"
        data-sv-part="account-copy"
        onClick={() => {
          clipboard.writeText(props.text).then(
            () => setCopied(true),
            () => setCopied(false),
          )
        }}
      >
        {props.label ?? props.t('ui.account.copy')}
      </Button>{' '}
      <span role="status">{copied ? props.t('ui.account.copied') : ''}</span>
    </>
  )
}

/** What {@link useAccountAction} returns. */
export interface AccountAction {
  readonly busy: boolean
  readonly error: string | undefined
  readonly done: string | undefined
  /**
   * Run one request at a time: clears the last outcome, reports a failure in the section (a 404
   * calls `onUnavailable` instead: the feature is off), and resolves with the success text, if
   * the action returns one.
   */
  readonly run: (action: () => Promise<string | undefined>) => Promise<void>
}

/** One section's request state: busy, the last error or success, and a single-flight runner. */
export function useAccountAction(onUnavailable?: () => void): AccountAction {
  const { t, locale, registry } = useStrutvane()
  const inFlight = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>()
  const [done, setDone] = useState<string | undefined>()
  const run = async (action: () => Promise<string | undefined>) => {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError(undefined)
    setDone(undefined)
    try {
      setDone(await action())
    } catch (failure) {
      if (isNotFound(failure) && onUnavailable) onUnavailable()
      else setError(failureText(failure, t, registry.messages, locale))
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }
  return { busy, error, done, run }
}

/**
 * A list of the person's things (sessions, tokens, passkeys), cached per person. A 404 means the
 * feature is off in this app: `onUnavailable` hides the section.
 */
export function useAccountList<T>(
  name: string,
  load: (signal: AbortSignal) => Promise<readonly T[]>,
  onUnavailable: () => void,
): UseQueryResult<readonly T[]> {
  const { actor } = useSession()
  const query = useQuery({
    queryKey: ['strutvane', 'account', name, actor.id],
    queryFn: ({ signal }) => load(signal),
  })
  const gone = query.isError && isNotFound(query.error)
  useEffect(() => {
    if (gone) onUnavailable()
  }, [gone, onUnavailable])
  return query
}

/**
 * The app's sign-in features (`GET {auth}/features`), cached for a minute and shared by the
 * account pages. `data` is `null` when auth doesn't report them (older auth): show everything and
 * let a 404 hide what is off.
 */
export function useAccountFeatures(): UseQueryResult<AccountFeatures | null> {
  const { client } = useAccount()
  return useQuery({
    queryKey: ['strutvane', 'session', 'features'],
    queryFn: ({ signal }) => client.features(signal),
    staleTime: 60_000,
  })
}
