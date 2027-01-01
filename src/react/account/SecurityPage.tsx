/**
 * The Security page (`/user/security`, linked from the user menu): the signed-in person's
 * password, two-factor authentication, passkeys, browser sessions and personal access tokens, each
 * wired to `@strutvane/auth`'s own routes (see each section's module).
 *
 * Which sections show comes from `GET {auth}/features` (RFC-0030 §3.3): a feature that is off has
 * no section. An auth that does not report features (404, older versions) gets every section, and
 * a section hides itself when its first request answers 404 (a disabled feature has no routes), so
 * the page never offers something the server refuses.
 *
 * While an administrator impersonates the person, the page shows a notice and nothing else: auth
 * refuses every security change then (403), and an admin must not read or end the person's
 * sessions and tokens through their account.
 *
 * Hooks: `security`, `security-password`, `security-two-factor`, `security-passkeys`,
 * `security-sessions`, `security-tokens` (each a `Card`), plus the parts listed in each section.
 *
 * @module
 */
import { type ReactElement, useCallback, useId, useState } from 'react'
import type { AccountFeatures } from '../../core/account-client.ts'
import { useStrutvane } from '../context.ts'
import { useSkins } from '../design-hooks.ts'
import { useDocumentTitle } from '../document-title.ts'
import { PageHeading } from '../PageHeading.tsx'
import { useAccount } from './context.ts'
import { PasskeySettings } from './PasskeySettings.tsx'
import { PasswordSettings } from './PasswordSettings.tsx'
import { SessionSettings } from './SessionSettings.tsx'
import { useAccountFeatures } from './shared.tsx'
import { TokenSettings } from './TokenSettings.tsx'
import { TwoFactorSettings } from './TwoFactorSettings.tsx'

/** The client-side route of the Security page. */
export const SECURITY_PATH = '/user/security'

type Section = 'password' | 'twoFactor' | 'passkeys' | 'browserSessions' | 'apiTokens'

/** The Security page. */
export function SecurityPage(): ReactElement {
  const { Alert } = useSkins()
  const { t } = useStrutvane()
  const account = useAccount()
  // The tab says "Security · App", never the person's name (see document-title.ts).
  useDocumentTitle(t('ui.security.title'))
  const id = useId()
  const titleId = `${id}-title`
  const features = useAccountFeatures()
  // Sections whose routes answered 404: the feature is off, whatever the report said.
  const [gone, setGone] = useState<ReadonlySet<Section>>(new Set())
  const hide = useCallback(
    (section: Section) => setGone((previous) => new Set(previous).add(section)),
    [],
  )
  const hideTwoFactor = useCallback(() => hide('twoFactor'), [hide])
  const hidePasskeys = useCallback(() => hide('passkeys'), [hide])
  const hideSessions = useCallback(() => hide('browserSessions'), [hide])
  const hideTokens = useCallback(() => hide('apiTokens'), [hide])

  const heading = <PageHeading title={t('ui.security.title')} titleId={titleId} />
  const impersonator = account.summary.impersonator
  if (impersonator || account.state?.impersonator)
    return (
      <section aria-labelledby={titleId} data-sv-part="security">
        {heading}
        <Alert tone="warning" role="status">
          {t('ui.security.impersonating', { user: account.summary.name ?? '' })}
        </Alert>
      </section>
    )
  if (features.isPending)
    return (
      <section aria-labelledby={titleId} data-sv-part="security">
        {heading}
        <p aria-live="polite">{t('ui.app.loading')}</p>
      </section>
    )
  // No report (older auth) or it failed to load: offer every section; each hides itself on 404.
  const report: AccountFeatures | null = features.data ?? null
  const shown = (section: Section) => !gone.has(section) && (report === null || report[section])

  return (
    <section aria-labelledby={titleId} data-sv-part="security">
      {heading}
      {shown('password') ? <PasswordSettings /> : null}
      {shown('twoFactor') ? <TwoFactorSettings onUnavailable={hideTwoFactor} /> : null}
      {shown('passkeys') ? <PasskeySettings onUnavailable={hidePasskeys} /> : null}
      {shown('browserSessions') ? <SessionSettings onUnavailable={hideSessions} /> : null}
      {shown('apiTokens') ? <TokenSettings onUnavailable={hideTokens} /> : null}
    </section>
  )
}
