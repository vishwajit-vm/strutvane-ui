/**
 * The Profile page (`/user/profile`, linked from the user menu): who the signed-in person is to
 * the app. Name and email (with its verification state and, when auth mails verification links,
 * "send it again"), the avatar's initials, the platform roles, the role in the current workspace,
 * and every workspace the person belongs to with the role in each.
 *
 * Read-only on purpose: `@strutvane/auth` 0.5.9 has no route to change a name or an email address
 * (strutvane-auth#71 asks for one). When it does, the fields become a form here; until then the
 * page shows nothing it could not do.
 *
 * Hooks: `profile`, `profile-identity`, `avatar`, `profile-roles`, `profile-workspaces`,
 * `profile-verified`.
 *
 * @module
 */
import { type ReactElement, useId, useState } from 'react'
import { roleLabel } from '../../core/account-summary.ts'
import { useStrutvane } from '../context.ts'
import { useSkins } from '../design-hooks.ts'
import { useDocumentTitle } from '../document-title.ts'
import { PageHeading } from '../PageHeading.tsx'
import { Link } from '../router.tsx'
import { useAccount } from './context.ts'
import { failureText, Outcome, useAccountFeatures } from './shared.tsx'

/** The client-side route of the Profile page. */
export const PROFILE_PATH = '/user/profile'

/** Props of {@link ProfilePage}. */
export interface ProfilePageProps {
  /** Where "Go to Security" leads, or `undefined` to leave the link out. */
  readonly securityPath?: string
}

/** The Profile page. */
export function ProfilePage(props: ProfilePageProps): ReactElement {
  const { Card, Badge, Button } = useSkins()
  const { t, locale, registry } = useStrutvane()
  const account = useAccount()
  // The tab says "Profile · App", never the person's name (see document-title.ts).
  useDocumentTitle(t('ui.profile.title'))
  // Whether auth mails verification links: offered once the report says so, or when auth has no
  // report (null, older auth; a 404 then says it is not available). Not while loading or after a
  // failed report (deny by default).
  const features = useAccountFeatures().data
  const emailVerification = features === null || features?.emailVerification === true
  const id = useId()
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState<string | undefined>()
  const [error, setError] = useState<string | undefined>()
  const { summary, state } = account
  const label = (role: string) => roleLabel(role, registry.messages, locale)
  const titleId = `${id}-title`

  let body: ReactElement
  if (account.failed) body = <Outcome error={t('ui.account.failed')} />
  else if (state === undefined) body = <p aria-live="polite">{t('ui.account.loading')}</p>
  else if (state === null) body = <p role="status">{t('ui.account.unavailable')}</p>
  else {
    const { user } = state
    const resend = async () => {
      setSending(true)
      setError(undefined)
      setSent(undefined)
      try {
        await account.client.resendVerification()
        setSent(t('ui.profile.resent', { email: user.email }))
      } catch (failure) {
        setError(failureText(failure, t, registry.messages, locale))
      } finally {
        setSending(false)
      }
    }
    const memberships = account.tenants ?? []
    body = (
      <>
        <Card heading={<h2>{t('ui.profile.details')}</h2>} data-sv-part="profile-identity">
          <span data-sv-part="avatar" aria-hidden="true">
            {summary.initials}
          </span>
          <dl>
            <dt>{t('ui.profile.name')}</dt>
            <dd>{user.name || '—'}</dd>
            <dt>{t('ui.profile.email')}</dt>
            <dd>
              {user.email}{' '}
              {user.emailVerified !== undefined ? (
                <span data-sv-part="profile-verified">
                  <Badge tone={user.emailVerified ? 'success' : 'warning'}>
                    {user.emailVerified ? t('ui.profile.verified') : t('ui.profile.unverified')}
                  </Badge>
                </span>
              ) : null}
            </dd>
          </dl>
          {user.emailVerified === false && emailVerification && !summary.impersonator ? (
            <>
              <Button variant="secondary" disabled={sending} onClick={() => void resend()}>
                {sending ? t('ui.profile.resending') : t('ui.profile.resend')}
              </Button>
              <Outcome error={error} done={sent} />
            </>
          ) : null}
        </Card>
        <Card heading={<h2>{t('ui.profile.roles')}</h2>} data-sv-part="profile-roles">
          <dl>
            <dt>{t('ui.profile.platformRoles')}</dt>
            <dd>
              {summary.platformRoles.length > 0
                ? summary.platformRoles.map(label).join(', ')
                : t('ui.profile.noRoles')}
            </dd>
            {summary.workspace ? (
              <>
                <dt>{t('ui.profile.workspaceRoles', { workspace: summary.workspace.name })}</dt>
                <dd>
                  {summary.workspaceRoles.length > 0
                    ? summary.workspaceRoles.map(label).join(', ')
                    : t('ui.profile.noRoles')}
                </dd>
              </>
            ) : null}
          </dl>
        </Card>
        {memberships.length > 0 ? (
          <Card heading={<h2>{t('ui.profile.workspaces')}</h2>} data-sv-part="profile-workspaces">
            <ul>
              {memberships.map((tenant) => (
                <li
                  key={tenant.tenantId}
                  aria-current={tenant.tenantId === summary.workspace?.id ? 'true' : undefined}
                >
                  {tenant.name}
                  {tenant.roles.length > 0 ? ` · ${tenant.roles.map(label).join(', ')}` : ''}
                </li>
              ))}
            </ul>
          </Card>
        ) : null}
        {props.securityPath !== undefined ? (
          <p>
            {t('ui.profile.securityHint')}{' '}
            <Link to={props.securityPath}>{t('ui.profile.securityLink')}</Link>
          </p>
        ) : null}
      </>
    )
  }

  return (
    <section aria-labelledby={titleId} data-sv-part="profile">
      <PageHeading title={t('ui.profile.title')} titleId={titleId} />
      {body}
    </section>
  )
}
