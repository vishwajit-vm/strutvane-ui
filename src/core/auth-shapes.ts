/**
 * Readers for the JSON shapes `@strutvane/auth` answers with (a person, a personal access token, a
 * passkey), shared by the session and account clients.
 *
 * Each reader checks every field it returns and answers `undefined` for anything else, so a
 * malformed answer never reaches a screen as a half-filled object: the caller decides whether that
 * is an error (`unexpected(...)`) or an item to skip. Extra fields are ignored (a newer auth may
 * add some); secrets are never read (a token list has no secret, and none is copied).
 *
 * @module
 */
import { isObject, nullableNumber } from './auth-transport.ts'
import type { ApiTokenSummary, PasskeySummary, SessionPerson } from './session-client.ts'

/** A person (`{ id, name, email }`), or `undefined` when a field is missing or mistyped. */
export function personFrom(value: unknown): SessionPerson | undefined {
  if (!isObject(value)) return undefined
  const { id, name, email } = value
  return typeof id === 'string' && typeof name === 'string' && typeof email === 'string'
    ? { id, name, email }
    : undefined
}

/** A personal access token as listed (never its secret), or `undefined`. */
export function tokenFrom(value: unknown): ApiTokenSummary | undefined {
  if (!isObject(value)) return undefined
  const { id, name, abilities, createdAt, lastUsedAt, expiresAt } = value
  if (
    typeof id !== 'string' ||
    typeof name !== 'string' ||
    !Array.isArray(abilities) ||
    typeof createdAt !== 'number' ||
    !nullableNumber(lastUsedAt) ||
    !nullableNumber(expiresAt)
  )
    return undefined
  return {
    id,
    name,
    abilities: abilities.filter((a): a is string => typeof a === 'string'),
    createdAt,
    lastUsedAt,
    expiresAt,
  }
}

/** A passkey as listed (no key material), or `undefined`. */
export function passkeyFrom(value: unknown): PasskeySummary | undefined {
  if (!isObject(value)) return undefined
  const { id, name, createdAt, lastUsedAt, backedUp } = value
  if (
    typeof id !== 'string' ||
    typeof name !== 'string' ||
    typeof createdAt !== 'number' ||
    !nullableNumber(lastUsedAt) ||
    typeof backedUp !== 'boolean'
  )
    return undefined
  return { id, name, createdAt, lastUsedAt, backedUp }
}
