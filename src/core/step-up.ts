/**
 * Step-up: run a sensitive account action, and when the server answers
 * `password_confirmation_required` (423, `@strutvane/auth`), ask for the password, confirm it, and
 * retry the action ONCE.
 *
 * Why the retry is limited to one: the confirmation opens a window on the server (3 hours by
 * default). If the retried action still asks for it, something else is wrong (a clock, a proxy that
 * drops the session cookie, a server bug), and asking again would trap the person in a loop of
 * password prompts. The second refusal is returned to the caller as it came.
 *
 * Who asks for the password is the caller's `confirm` function (the React app shows a dialog). It
 * resolves `true` once the server ACCEPTED the password (a wrong password keeps the dialog open,
 * so the action is never retried on a refused confirmation), and `false` when the person cancels.
 *
 * Framework-free, like the rest of `core`.
 *
 * @module
 */
import { isApiProblemError } from './problems.ts'

/** The code `@strutvane/auth` answers when an action needs a recent password confirmation. */
export const PASSWORD_CONFIRMATION_REQUIRED_CODE = 'password_confirmation_required'

/** Whether `error` is the server asking for a password confirmation first. */
export function needsPasswordConfirmation(error: unknown): boolean {
  return isApiProblemError(error) && error.problem.code === PASSWORD_CONFIRMATION_REQUIRED_CODE
}

/**
 * Thrown by {@link withPasswordConfirmation} when the person cancels the password prompt. Nothing
 * was changed on the server; callers usually just stay where they are, without an error banner.
 */
export class PasswordConfirmationCancelledError extends Error {
  constructor() {
    super('The password confirmation was cancelled; nothing was changed.')
    this.name = 'PasswordConfirmationCancelledError'
  }
}

/** Is this the cancellation of a password prompt? (Checks the name, so it works across bundles.) */
export function isPasswordConfirmationCancelled(error: unknown): boolean {
  return error instanceof Error && error.name === 'PasswordConfirmationCancelledError'
}

/**
 * Run `action`; if the server asks for a password confirmation, call `confirm` and, once the
 * password is accepted, run `action` one more time.
 *
 * @param action The sensitive request (create a token, register a passkey…). It must be safe to
 *   send twice: the first attempt was refused before anything changed.
 * @param confirm Asks for the password and confirms it on the server; `true` when accepted,
 *   `false` when cancelled.
 * @throws {PasswordConfirmationCancelledError} when `confirm` resolves `false`.
 * @throws whatever `action` throws otherwise, including a second `password_confirmation_required`.
 *
 * @example
 * ```ts
 * const created = await withPasswordConfirmation(
 *   () => session.createApiToken({ name: 'CI' }),
 *   () => askForPasswordAndConfirm(), // e.g. the dialog of usePasswordConfirmation()
 * )
 * ```
 */
export async function withPasswordConfirmation<T>(
  action: () => Promise<T>,
  confirm: () => Promise<boolean>,
): Promise<T> {
  try {
    return await action()
  } catch (error) {
    if (!needsPasswordConfirmation(error)) throw error
  }
  if (!(await confirm())) throw new PasswordConfirmationCancelledError()
  return await action()
}
