/**
 * Security page, "Browser sessions": where the person is signed in (`GET {auth}/user/sessions`),
 * with "Sign out" for one other session (`DELETE {auth}/user/sessions/:handle`) and "Sign out
 * other sessions" (`DELETE {auth}/user/other-sessions`, which may ask for the password).
 *
 * This browser's own session is marked and has no "Sign out" button here (the user menu's Sign
 * out ends it, with the server's confirmation). A session an administrator opened by
 * impersonating the person is labelled as such. Each button's accessible name says which session
 * it ends, so a list of "Sign out" buttons is not ambiguous to a screen reader.
 *
 * @module
 */
import { useQueryClient } from '@tanstack/react-query'
import { type ReactElement, useId } from 'react'
import type { BrowserSession } from '../../core/account-client.ts'
import { useStrutvane } from '../context.ts'
import { useSkins } from '../design-hooks.ts'
import { useSession } from '../session-context.ts'
import { useAccount } from './context.ts'
import { formatTime, Outcome, useAccountAction, useAccountList } from './shared.tsx'

/** The "Browser sessions" section. */
export function SessionSettings(props: { readonly onUnavailable: () => void }): ReactElement {
  const { Card, Badge, Button } = useSkins()
  const { t, locale } = useStrutvane()
  const { client } = useAccount()
  const { withPasswordConfirmation } = useSession()
  const queryClient = useQueryClient()
  const id = useId()
  const sessions = useAccountList<BrowserSession>(
    'sessions',
    (signal) => client.sessions(signal),
    props.onUnavailable,
  )
  const action = useAccountAction(props.onUnavailable)
  const reload = () =>
    queryClient.invalidateQueries({ queryKey: ['strutvane', 'account', 'sessions'] })
  const device = (s: BrowserSession) => s.userAgent ?? t('ui.security.sessions.unknownDevice')
  const others = (sessions.data ?? []).filter((s) => !s.current)
  const titleId = `${id}-title`

  return (
    <Card
      heading={<h2 id={titleId}>{t('ui.security.sessions.title')}</h2>}
      data-sv-part="security-sessions"
    >
      <p>{t('ui.security.sessions.intro')}</p>
      {sessions.isPending ? <p aria-live="polite">{t('ui.app.loading')}</p> : null}
      {sessions.data ? (
        <ul aria-labelledby={titleId} data-sv-part="session-list">
          {sessions.data.map((s) => {
            const time = formatTime(s.lastSeenAt, locale)
            return (
              <li
                key={s.handle}
                data-sv-part="session"
                data-sv-current={s.current ? 'true' : undefined}
              >
                <span data-sv-part="session-device">{device(s)}</span>
                {s.ip ? <span data-sv-part="session-ip"> · {s.ip}</span> : null}{' '}
                {s.current ? (
                  <Badge tone="accent">{t('ui.security.sessions.current')}</Badge>
                ) : null}
                {s.impersonated ? (
                  <Badge tone="warning">{s.label ?? t('ui.security.sessions.impersonated')}</Badge>
                ) : null}
                <br />
                <span data-sv-part="session-last-seen">
                  {t('ui.security.sessions.lastSeen', { time })}
                </span>
                {!s.current ? (
                  <>
                    {' '}
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={action.busy}
                      aria-label={t('ui.security.sessions.revokeLabel', {
                        device: device(s),
                        time,
                      })}
                      onClick={() =>
                        void action.run(async () => {
                          await client.revokeSession(s.handle)
                          await reload()
                          return t('ui.security.sessions.revoked')
                        })
                      }
                    >
                      {t('ui.security.sessions.revoke')}
                    </Button>
                  </>
                ) : null}
              </li>
            )
          })}
        </ul>
      ) : null}
      {others.length > 0 ? (
        <Button
          variant="secondary"
          disabled={action.busy}
          onClick={() =>
            void action.run(async () => {
              const count = await withPasswordConfirmation(() => client.revokeOtherSessions())
              await reload()
              return t('ui.security.sessions.revokedOthers', { count })
            })
          }
        >
          {t('ui.security.sessions.revokeOthers')}
        </Button>
      ) : null}
      <Outcome error={action.error} done={action.done} />
    </Card>
  )
}
