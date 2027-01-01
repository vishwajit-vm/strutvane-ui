/**
 * The words for a refused new password: the UI's catalog first (`ui.resetPassword.issue.<code>`:
 * `too_short`, `compromised`, …), then the server's own message. Shared by the reset-password
 * screen and the change-password form on the Security page, so a refused password reads the same
 * on both.
 *
 * @module
 */
import { formatMessage, type MessageCatalog } from './messages.ts'

/**
 * The message for one password issue.
 *
 * @example
 * passwordIssueText(defaultMessages, 'en', { code: 'too_short', message: 'Too short' })
 * // 'This password is too short. Choose a longer one.'
 */
export function passwordIssueText(
  messages: MessageCatalog,
  locale: string,
  issue: { readonly code: string; readonly message: string },
): string {
  const key = `ui.resetPassword.issue.${issue.code}`
  return Object.hasOwn(messages, key) ? formatMessage(messages, key, {}, locale) : issue.message
}
