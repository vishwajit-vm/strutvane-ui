/**
 * Security page, "Passkeys": the person's passkeys (`GET {auth}/user/passkeys`, no key material),
 * "Remove" with an "are you sure?" (`DELETE {auth}/user/passkeys/:id`; auth refuses with 409
 * `last_sign_in_method` when it is the only way in, and the page says what to do), and "Add a
 * passkey" only where the browser can create one.
 *
 * Adding uses auth's JSON options (`SessionClient.passkeyRegistrationOptions`), the browser's
 * `PublicKeyCredential.parseCreationOptionsFromJSON` and `navigator.credentials.create`, then
 * `SessionClient.registerPasskey` with the credential's `toJSON()`. Both requests may ask for the
 * password first. A browser without the JSON helpers shows "This browser cannot create passkeys"
 * instead of a button that would fail; cancelling the device prompt adds nothing and says so.
 *
 * @module
 */
import { useQueryClient } from '@tanstack/react-query'
import { type ReactElement, useId, useState } from 'react'
import type { PasskeySummary } from '../../core/session-client.ts'
import { useStrutvane } from '../context.ts'
import { useSkins } from '../design-hooks.ts'
import { useSession } from '../session-context.ts'
import { useAccount } from './context.ts'
import { ConfirmAction, formatTime, Outcome, useAccountAction, useAccountList } from './shared.tsx'

/** What this page needs from the browser's WebAuthn JSON helpers. */
interface PasskeyBrowser {
  readonly parse: (options: Readonly<Record<string, unknown>>) => PublicKeyCredentialCreationOptions
  readonly create: (options: CredentialCreationOptions) => Promise<Credential | null>
}

/** The browser's passkey helpers, or `undefined` when it cannot create passkeys from JSON. */
export function passkeyBrowser(): PasskeyBrowser | undefined {
  const pkc = typeof PublicKeyCredential === 'undefined' ? undefined : PublicKeyCredential
  const credentials = typeof navigator === 'undefined' ? undefined : navigator.credentials
  // Feature-checked at runtime: older browsers have WebAuthn but not the JSON helpers.
  if (!pkc || typeof pkc.parseCreationOptionsFromJSON !== 'function') return undefined
  if (typeof credentials?.create !== 'function') return undefined
  return {
    // auth sends the standard JSON form; the browser validates it and throws on anything else.
    parse: (options) =>
      pkc.parseCreationOptionsFromJSON(
        options as unknown as PublicKeyCredentialCreationOptionsJSON,
      ),
    create: (options) => credentials.create(options),
  }
}

/** The credential's JSON form (`PublicKeyCredential.toJSON()`), or `undefined`. */
function credentialJson(credential: Credential | null): unknown {
  const toJSON = (credential as { toJSON?: () => unknown } | null)?.toJSON
  return typeof toJSON === 'function' ? toJSON.call(credential) : undefined
}

/** The "Passkeys" section. */
export function PasskeySettings(props: { readonly onUnavailable: () => void }): ReactElement {
  const { Card, Button } = useSkins()
  const { t, locale } = useStrutvane()
  const { client } = useAccount()
  const session = useSession()
  const queryClient = useQueryClient()
  const id = useId()
  const passkeys = useAccountList<PasskeySummary>(
    'passkeys',
    (signal) => client.passkeys(signal),
    props.onUnavailable,
  )
  const action = useAccountAction(props.onUnavailable)
  const [removing, setRemoving] = useState<PasskeySummary | undefined>()
  const browser = passkeyBrowser()
  const reload = () =>
    queryClient.invalidateQueries({ queryKey: ['strutvane', 'account', 'passkeys'] })
  const titleId = `${id}-title`

  const add = (helpers: PasskeyBrowser) =>
    action.run(async () => {
      const options = await session.withPasswordConfirmation(() =>
        session.client.passkeyRegistrationOptions(),
      )
      let credential: Credential | null
      try {
        credential = await helpers.create({ publicKey: helpers.parse(options) })
      } catch {
        // The person closed the device prompt, or the device refused: nothing was created.
        return t('ui.security.passkeys.cancelled')
      }
      const response = credentialJson(credential)
      if (response === undefined) return t('ui.security.passkeys.cancelled')
      await session.withPasswordConfirmation(() => session.client.registerPasskey({ response }))
      await reload()
      return t('ui.security.passkeys.added')
    })

  return (
    <Card
      heading={<h2 id={titleId}>{t('ui.security.passkeys.title')}</h2>}
      data-sv-part="security-passkeys"
    >
      <p>{t('ui.security.passkeys.intro')}</p>
      {passkeys.isPending ? <p aria-live="polite">{t('ui.app.loading')}</p> : null}
      {passkeys.data?.length === 0 ? <p>{t('ui.security.passkeys.empty')}</p> : null}
      {passkeys.data && passkeys.data.length > 0 ? (
        <ul aria-labelledby={titleId} data-sv-part="passkey-list">
          {passkeys.data.map((passkey) => (
            <li key={passkey.id} data-sv-part="passkey">
              <strong>{passkey.name}</strong>
              <br />
              <span data-sv-part="passkey-usage">
                {t('ui.security.passkeys.lastUsed', {
                  time:
                    passkey.lastUsedAt === null
                      ? t('ui.account.never')
                      : formatTime(passkey.lastUsedAt, locale),
                })}
              </span>{' '}
              <Button
                variant="ghost"
                size="sm"
                disabled={action.busy}
                aria-label={t('ui.security.passkeys.removeLabel', { name: passkey.name })}
                onClick={() => setRemoving(passkey)}
              >
                {t('ui.security.passkeys.remove')}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {browser ? (
        <Button variant="secondary" disabled={action.busy} onClick={() => void add(browser)}>
          {action.busy ? t('ui.security.passkeys.adding') : t('ui.security.passkeys.add')}
        </Button>
      ) : (
        <p data-sv-part="passkey-unsupported">{t('ui.security.passkeys.unsupported')}</p>
      )}
      <Outcome error={action.error} done={action.done} />
      {removing ? (
        <ConfirmAction
          title={t('ui.security.passkeys.removeTitle', { name: removing.name })}
          description={t('ui.security.passkeys.removeDescription')}
          confirmLabel={t('ui.security.passkeys.remove')}
          cancelLabel={t('ui.account.cancel')}
          busy={action.busy}
          onCancel={() => setRemoving(undefined)}
          onConfirm={() => {
            const passkey = removing
            setRemoving(undefined)
            void action.run(async () => {
              await session.withPasswordConfirmation(() => client.removePasskey(passkey.id))
              await reload()
              return t('ui.security.passkeys.removed')
            })
          }}
        />
      ) : null}
    </Card>
  )
}
