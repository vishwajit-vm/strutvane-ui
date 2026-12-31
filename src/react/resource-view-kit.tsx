/**
 * What the board and calendar screens share (hub RFC-0037 §4.6, §5.3, §5.4): the page frame, the
 * fail-closed "not available" state, the polite live region for drag announcements, and what a
 * failed move turns into (rollback reason, reload, sign in again, retry after `Retry-After`).
 *
 * Nothing here draws a look: the page is the design's `PageHeader` slot, notices are its `Alert`,
 * buttons its `Button`; every other element carries a `data-sv-part` hook for the design.
 *
 * @module
 */
import type { Problem, ResourceDescriptor } from '@strutvane/framework/contracts'
import {
  type ReactElement,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'
import { isApiProblemError } from '../core/problems.ts'
import { resolveCell } from '../core/registry.ts'
import {
  MoveBodyError,
  type MoveOutcome,
  moveOutcome,
  problemReason,
  retryAfterSeconds,
} from '../core/resource-views/moves.ts'
import { cleanText } from '../core/screen-parse.ts'
import type { ScreenBase } from '../core/screens.ts'
import type { ApiRecord, ResourceApi } from '../core/types.ts'
import { useStrutvane } from './context.ts'
import { useIllustrations, useSkins } from './design-hooks.ts'
import { PageHeading } from './PageHeading.tsx'
import { RenderBoundary } from './RenderBoundary.tsx'

/** Longest card or event title placed in an announcement, in characters. */
export const MAX_ANNOUNCED_TITLE = 120

/**
 * A row's title as plain text for labels and announcements: control and bidirectional characters
 * removed and capped (RFC-0037 §7 "Text in announcements"), `#<id>` when the row has none.
 *
 * @example
 * rowTitle({ name: 'Acme\u202E' }, 'name', '7') // 'Acme'
 */
export function rowTitle(
  row: Readonly<Record<string, unknown>>,
  field: string,
  id: string,
): string {
  const value = Object.hasOwn(row, field) ? row[field] : undefined
  const raw =
    typeof value === 'string'
      ? value
      : typeof value === 'number' || typeof value === 'boolean'
        ? String(value)
        : ''
  return cleanText(raw, MAX_ANNOUNCED_TITLE) ?? `#${cleanText(id, 40) ?? ''}`
}

/** Props of {@link ResourceViewFrame}. */
export interface ResourceViewFrameProps {
  readonly screen: ScreenBase
  readonly titleId: string
  readonly actions?: ReactNode
  readonly children: ReactNode
}

/** The page around a board or calendar: a labelled section with the screen's heading. */
export function ResourceViewFrame(props: ResourceViewFrameProps): ReactElement {
  const { screen } = props
  return (
    <section
      aria-labelledby={props.titleId}
      data-sv-part="screen"
      data-sv-screen-type={screen.type}
    >
      <PageHeading
        title={screen.title}
        titleId={props.titleId}
        actions={props.actions}
        {...(screen.description !== undefined
          ? { meta: <p data-sv-part="screen-description">{screen.description}</p> }
          : {})}
      />
      {props.children}
    </section>
  )
}

/**
 * The fail-closed page (RFC-0037 §4.6): the entry doesn't fit this actor's resource, so nothing
 * is requested and nothing about why is shown (the reason could reveal a hidden field).
 */
export function NotAvailable(props: { readonly screen: ScreenBase }): ReactElement {
  const { t } = useStrutvane()
  const { Empty } = useIllustrations()
  const titleId = useId()
  return (
    <ResourceViewFrame screen={props.screen} titleId={titleId}>
      <div data-sv-part="empty" role="alert">
        <Empty />
        <p>{t('ui.resourceView.notAvailable')}</p>
      </div>
    </ResourceViewFrame>
  )
}

/** A live region and the function that speaks into it. */
export interface Announcer {
  /** Render this once inside the screen. */
  readonly region: ReactElement
  /** Say `text` politely; the same text twice is said twice. */
  readonly announce: (text: string) => void
}

/**
 * A polite live region for drag and drop (WCAG 2.2 SC 4.1.3), visually hidden. A message is
 * cleared first and set on the next tick, so saying the same sentence again is announced again.
 */
export function useAnnouncer(): Announcer {
  const [message, setMessage] = useState('')
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const announce = useCallback((text: string) => {
    clearTimeout(timer.current)
    setMessage('')
    timer.current = setTimeout(() => setMessage(text), 30)
  }, [])
  return {
    region: (
      <p role="status" aria-live="polite" aria-atomic="true" data-sv-part="visually-hidden">
        {message}
      </p>
    ),
    announce,
  }
}

/** What a failed move means for the screen. */
export interface MoveFailure {
  readonly outcome: Exclude<MoveOutcome, 'confirm'>
  /** The sentence to show and announce (already plain text). */
  readonly message: string
  /** Seconds before a retry may be offered (429), when the outcome is `throttled`. */
  readonly waitSeconds?: number
  /** Whether a Retry action is offered (5xx, no answer, and 429 after its wait). */
  readonly retryable: boolean
}

/**
 * Turn the error a move threw into what the screen does (RFC-0037 §5.3). A body the UI refused to
 * send (`MoveBodyError`) and any other local error are a generic failure: nothing was sent.
 */
export function useMoveFailure(): (error: unknown, title: string) => MoveFailure {
  const { t } = useStrutvane()
  return useCallback(
    (error: unknown, title: string): MoveFailure => {
      if (error instanceof MoveBodyError || !isApiProblemError(error))
        return {
          outcome: 'reject',
          message: t('resource-views.client.failed_generic', { title }),
          retryable: false,
        }
      const problem: Problem = error.problem
      const outcome = moveOutcome(problem.status)
      switch (outcome) {
        case 'reauth':
          return { outcome, message: t('resource-views.client.signed_out'), retryable: false }
        case 'gone':
          return { outcome, message: t('resource-views.client.gone', { title }), retryable: false }
        case 'stale':
          return { outcome, message: t('resource-views.client.stale'), retryable: false }
        case 'throttled': {
          const seconds = retryAfterSeconds(error.retryAfter)
          return {
            outcome,
            message: t('resource-views.client.throttled', { title, seconds }),
            waitSeconds: seconds,
            retryable: true,
          }
        }
        case 'retry':
          return {
            outcome,
            message: t('resource-views.client.failed_generic', { title }),
            retryable: true,
          }
        default: {
          // A 2xx never throws, so what's left is a refusal (403, 422, other 4xx): the server's
          // reason, as plain text (never a 5xx detail: those are `retry` above).
          const reason = problemReason(problem)
          return {
            outcome: 'reject',
            message:
              reason === null
                ? t('resource-views.client.failed_generic', { title })
                : t('resource-views.client.failed', { title, reason }),
            retryable: false,
          }
        }
      }
    },
    [t],
  )
}

/**
 * Whether `seconds` have passed since `key` last changed (`true` at once without a wait). A 429's
 * `Retry-After` gates every Try again / Retry button with it (RFC-0037 §5.3).
 */
export function useWaited(seconds: number | undefined, key: unknown): boolean {
  const [waited, setWaited] = useState(seconds === undefined)
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` restarts the wait for a new failure.
  useEffect(() => {
    setWaited(seconds === undefined)
    if (seconds === undefined) return
    const timer = setTimeout(() => setWaited(true), seconds * 1000)
    return () => clearTimeout(timer)
  }, [seconds, key])
  return waited
}

/** Seconds to wait before retrying a refused read: its `Retry-After` for a 429, else none. */
export function readWaitSeconds(error: unknown): number | undefined {
  return isApiProblemError(error) && error.problem.status === 429
    ? retryAfterSeconds(error.retryAfter)
    : undefined
}

/** Props of {@link RetryButton}. */
export interface RetryButtonProps {
  /** Seconds before the button appears (a 429's `Retry-After`); none: at once. */
  readonly waitSeconds: number | undefined
  /** The failure this retries: the wait starts again when it changes (a new failure). */
  readonly failure: unknown
  readonly onClick: () => void
}

/** The Retry button of a failed read, shown only once `Retry-After` has passed. */
export function RetryButton(props: RetryButtonProps): ReactElement | null {
  const { t } = useStrutvane()
  const { Button } = useSkins()
  const waited = useWaited(props.waitSeconds, props.failure)
  if (!waited) return null
  return (
    <Button size="sm" onClick={props.onClick}>
      {t('ui.screen.retry')}
    </Button>
  )
}

/** Props of {@link MoveNotice}. */
export interface MoveNoticeProps {
  readonly failure: MoveFailure | undefined
  /** Try the same move again (offered for 5xx / no answer, and for 429 after its wait). */
  readonly onRetry: (() => void) | undefined
  readonly onDismiss: () => void
}

/**
 * The visible notice of the last failed move, with Try again where it makes sense. After a 429
 * the button appears only once `Retry-After` has passed (RFC-0037 §5.3).
 */
export function MoveNotice(props: MoveNoticeProps): ReactElement | null {
  const { t } = useStrutvane()
  const { Alert, Button } = useSkins()
  const { failure } = props
  const waited = useWaited(failure?.waitSeconds, failure)
  if (failure === undefined) return null
  const canRetry = failure.retryable && props.onRetry !== undefined && waited
  return (
    <Alert tone={failure.outcome === 'throttled' ? 'warning' : 'danger'} data-sv-part="move-notice">
      {failure.message}{' '}
      {canRetry ? (
        <Button size="sm" onClick={props.onRetry}>
          {t('resource-views.client.retry')}
        </Button>
      ) : null}{' '}
      <Button size="sm" variant="ghost" onClick={props.onDismiss}>
        {t('ui.resourceView.close')}
      </Button>
    </Alert>
  )
}

/** Props of {@link CardFields}. */
export interface CardFieldsProps {
  readonly resource: ResourceDescriptor
  /** The entry's `cardFields`, already checked against the descriptor. */
  readonly fields: readonly string[]
  readonly record: ApiRecord
}

/**
 * A card's or event's extra fields as a `<dl>`, each value drawn by the registry's cell for its
 * field (the same renderers as the list), each inside its own render boundary.
 */
export function CardFields(props: CardFieldsProps): ReactElement | null {
  const { registry, t } = useStrutvane()
  const descriptors = props.fields.flatMap((name) => {
    const field = props.resource.fields.find((f) => f.name === name)
    return field === undefined ? [] : [field]
  })
  if (descriptors.length === 0) return null
  return (
    <dl data-sv-part="view-card-fields">
      {descriptors.map((field) => {
        const Cell = resolveCell(registry, props.resource, field)
        return (
          <div key={field.name} data-sv-type={field.type}>
            <dt>{field.label}</dt>
            <dd>
              <RenderBoundary fallback={t('ui.cell.error')} resetKey={props.record[field.name]}>
                <Cell
                  field={field}
                  value={props.record[field.name]}
                  record={props.record}
                  resource={props.resource}
                />
              </RenderBoundary>
            </dd>
          </div>
        )
      })}
    </dl>
  )
}

/**
 * The app's `ResourceApi.listSearch` (bound once per `api`) and its "sign in again" callback as a
 * stable function, so the screens' load effects depend on neither a new bound function nor an
 * inline callback on every render (which would reload every lane on every render).
 */
export function useViewApi(): {
  readonly listSearch: ResourceApi['listSearch']
  readonly reauth: () => void
} {
  const { api, onUnauthenticated } = useStrutvane()
  const latest = useRef(onUnauthenticated)
  latest.current = onUnauthenticated
  const listSearch = useMemo(() => api.listSearch?.bind(api), [api])
  const reauth = useCallback(() => latest.current?.(), [])
  return { listSearch, reauth }
}
