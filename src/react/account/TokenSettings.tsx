/**
 * Security page, "API tokens": the person's personal access tokens (`GET {auth}/user/api-tokens`,
 * never their secrets), a form to create one (`SessionClient.createApiToken`, which may ask for
 * the password) and "Revoke" with an "are you sure?" (`DELETE {auth}/user/api-tokens/:id`).
 *
 * A new token's plain text is shown once, in a read-only field with Copy, and is dropped from the
 * page as soon as another token is created or the page is left: it is never cached, logged or put
 * in the URL.
 *
 * @module
 */
import { useQueryClient } from '@tanstack/react-query'
import { type FormEvent, type ReactElement, useId, useState } from 'react'
import type { ApiTokenSummary } from '../../core/session-client.ts'
import { useStrutvane } from '../context.ts'
import { useSkins } from '../design-hooks.ts'
import { useSession } from '../session-context.ts'
import { useAccount } from './context.ts'
import {
  ConfirmAction,
  CopyButton,
  formatTime,
  Outcome,
  useAccountAction,
  useAccountList,
} from './shared.tsx'

/** The "API tokens" section. */
export function TokenSettings(props: { readonly onUnavailable: () => void }): ReactElement {
  const { Card, Button, Field, Input } = useSkins()
  const { t, locale } = useStrutvane()
  const { client } = useAccount()
  const session = useSession()
  const queryClient = useQueryClient()
  const id = useId()
  const tokens = useAccountList<ApiTokenSummary>(
    'api-tokens',
    (signal) => client.apiTokens(signal),
    props.onUnavailable,
  )
  const action = useAccountAction(props.onUnavailable)
  const [name, setName] = useState('')
  const [created, setCreated] = useState<string | undefined>()
  const [revoking, setRevoking] = useState<ApiTokenSummary | undefined>()
  const reload = () =>
    queryClient.invalidateQueries({ queryKey: ['strutvane', 'account', 'api-tokens'] })
  const titleId = `${id}-title`

  const create = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const tokenName = name.trim()
    if (tokenName === '') return
    setCreated(undefined)
    void action.run(async () => {
      const result = await session.withPasswordConfirmation(() =>
        session.client.createApiToken({ name: tokenName }),
      )
      setName('')
      setCreated(result.plainText)
      await reload()
      return undefined
    })
  }

  const describe = (token: ApiTokenSummary) =>
    [
      token.lastUsedAt === null
        ? t('ui.security.tokens.lastUsed', { time: t('ui.account.never') })
        : t('ui.security.tokens.lastUsed', { time: formatTime(token.lastUsedAt, locale) }),
      token.expiresAt === null
        ? undefined
        : t('ui.security.tokens.expires', { time: formatTime(token.expiresAt, locale) }),
    ]
      .filter(Boolean)
      .join(' · ')

  return (
    <Card
      heading={<h2 id={titleId}>{t('ui.security.tokens.title')}</h2>}
      data-sv-part="security-tokens"
    >
      <p>{t('ui.security.tokens.intro')}</p>
      <form onSubmit={create} noValidate data-sv-part="token-form">
        <Field label={t('ui.security.tokens.name')} htmlFor={`${id}-name`} required>
          <Input
            id={`${id}-name`}
            name="name"
            autoComplete="off"
            required
            aria-required
            maxLength={255}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Button type="submit" variant="secondary" disabled={action.busy || name.trim() === ''}>
          {action.busy ? t('ui.security.tokens.creating') : t('ui.security.tokens.create')}
        </Button>
      </form>
      {created !== undefined ? (
        <div data-sv-part="token-created" role="status">
          <p>{t('ui.security.tokens.created')}</p>
          <Input
            readOnly
            aria-label={t('ui.security.tokens.title')}
            value={created}
            data-sv-part="token-plain-text"
            onFocus={(e) => e.currentTarget.select()}
          />{' '}
          <CopyButton text={created} t={t} />
        </div>
      ) : null}
      {tokens.isPending ? <p aria-live="polite">{t('ui.app.loading')}</p> : null}
      {tokens.data?.length === 0 ? <p>{t('ui.security.tokens.empty')}</p> : null}
      {tokens.data && tokens.data.length > 0 ? (
        <ul aria-labelledby={titleId} data-sv-part="token-list">
          {tokens.data.map((token) => (
            <li key={token.id} data-sv-part="token">
              <strong>{token.name}</strong>
              {token.abilities.length > 0 ? ` (${token.abilities.join(', ')})` : ''}
              <br />
              <span data-sv-part="token-usage">{describe(token)}</span>{' '}
              <Button
                variant="ghost"
                size="sm"
                disabled={action.busy}
                aria-label={t('ui.security.tokens.revokeLabel', { name: token.name })}
                onClick={() => setRevoking(token)}
              >
                {t('ui.security.tokens.revoke')}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      <Outcome error={action.error} done={action.done} />
      {revoking ? (
        <ConfirmAction
          title={t('ui.security.tokens.revokeTitle', { name: revoking.name })}
          description={t('ui.security.tokens.revokeDescription')}
          confirmLabel={t('ui.security.tokens.revoke')}
          cancelLabel={t('ui.account.cancel')}
          busy={action.busy}
          onCancel={() => setRevoking(undefined)}
          onConfirm={() => {
            const token = revoking
            setRevoking(undefined)
            void action.run(async () => {
              await client.revokeApiToken(token.id)
              await reload()
              return t('ui.security.tokens.revoked')
            })
          }}
        />
      ) : null}
    </Card>
  )
}
