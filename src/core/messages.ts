/**
 * Message catalogs and a small, safe ICU-style formatter (RFC-0003 §2).
 *
 * The same catalog renders client-side validation messages and UI text, so a message reads the same
 * whether the browser or the server produced it. Supported syntax (a deliberate subset of ICU
 * MessageFormat, enough for validation and UI copy):
 *
 * - `{name}`: a parameter.
 * - `{count, plural, =0 {none} one {# item} other {# items}}`: plural selection by
 *   `Intl.PluralRules` for the locale, with exact `=N` matches first. `#` is the formatted number.
 * - `{status, select, draft {Draft} other {Unknown}}`: selection by string value.
 * - `'{'` escapes a literal brace (ICU quoting), `''` is a literal apostrophe.
 *
 * Safety: the formatter never evaluates code and never throws. A template that fails to parse is
 * rendered with simple `{name}` substitution, and unknown parameters stay visible (`{min}`) so a
 * missing value is noticed in development instead of silently disappearing.
 *
 * @module
 */
import type { IssueParam } from '@strutvane/framework/contracts'

/** Messages keyed by stable code (`too_small`) or UI key (`ui.list.showing`). */
export type MessageCatalog = Readonly<Record<string, string>>

/** Parameters a message can use. */
export type MessageParams = Readonly<Record<string, IssueParam>>

/** The built-in English catalog: validation codes (shared with the server) and UI text. */
export const defaultMessages: MessageCatalog = Object.freeze({
  // Validation (same codes and words as the server's catalog)
  required: '{attribute} is required.',
  too_small: '{attribute} must be at least {min}.',
  too_big: '{attribute} must be at most {max}.',
  too_short: '{attribute} must be at least {min, plural, one {# character} other {# characters}}.',
  too_long: '{attribute} must be at most {max, plural, one {# character} other {# characters}}.',
  invalid_enum: '{attribute} must be one of: {values}.',
  invalid_date: '{attribute} must be a valid date.',
  invalid_number: '{attribute} must be a number.',
  invalid_integer: '{attribute} must be a whole number.',
  invalid_format: '{attribute} has an invalid format.',
  invalid_json: '{attribute} must be valid JSON.',
  unique: 'This {attribute} is already taken.',
  date_before_field: '{attribute} must be on or after {other}.',
  unknown: '{attribute} is invalid.',
  // UI: lists
  'ui.list.search': 'Search {resource}',
  'ui.list.loading': 'Loading {resource}…',
  'ui.list.showing': 'Showing {count} {resource}',
  'ui.list.empty': 'No {resource} match these filters.',
  'ui.list.loadFailed': 'Could not load the list. Please retry.',
  'ui.list.new': 'New {resource}',
  'ui.list.edit': 'Edit {title}',
  'ui.list.delete': 'Delete {title}',
  'ui.list.view': 'Open {title}',
  'ui.list.viewShort': 'Open',
  'ui.list.editShort': 'Edit',
  'ui.list.deleteShort': 'Delete',
  'ui.list.confirmDelete': 'Delete {title}? This cannot be undone.',
  'ui.list.deleteFailed': 'Could not delete {title}.',
  'ui.list.actions': 'Actions',
  'ui.list.previous': 'Previous page',
  'ui.list.next': 'Next page',
  'ui.list.pagination': '{resource} pagination',
  // UI: filters
  'ui.filter.form': 'Filter {resource}',
  'ui.filter.field': 'Filter field',
  'ui.filter.operator': 'Operator',
  'ui.filter.value': 'Value',
  'ui.filter.from': 'From',
  'ui.filter.to': 'To',
  'ui.filter.add': 'Add filter',
  'ui.filter.active': 'Active filters',
  'ui.filter.remove': 'Remove filter: {filter}',
  'ui.filter.invalid': 'Enter a valid value for {attribute}.',
  'ui.filter.valuesHelp': 'Separate several values with commas.',
  'ui.filter.chip': '{attribute} {operator} {value}',
  'ui.filter.chipNull': '{attribute} {operator}',
  'ui.filter.chipBetween': '{attribute} {operator} {from} and {to}',
  // UI: filter operators
  'ui.op.eq': 'is',
  'ui.op.ne': 'is not',
  'ui.op.gt': '>',
  'ui.op.gte': '≥',
  'ui.op.lt': '<',
  'ui.op.lte': '≤',
  'ui.op.in': 'is any of',
  'ui.op.nin': 'is none of',
  'ui.op.isNull': 'is empty',
  'ui.op.isNotNull': 'is not empty',
  'ui.op.contains': 'contains',
  'ui.op.startsWith': 'starts with',
  'ui.op.endsWith': 'ends with',
  'ui.op.between': 'is between',
  // UI: forms
  'ui.form.create': 'New {resource}',
  'ui.form.edit': 'Edit {resource}',
  'ui.form.submitCreate': 'Create {resource}',
  'ui.form.submitEdit': 'Save changes',
  'ui.form.cancel': 'Cancel',
  'ui.form.loading': 'Loading {resource}…',
  'ui.form.loadFailed': 'Could not load this record.',
  'ui.form.unexpected': 'Something went wrong. Your changes are kept. Please try again.',
  'ui.form.add': 'Add {item}',
  'ui.form.remove': 'Remove {item} {index}',
  'ui.form.select': 'Select…',
  'ui.form.searchRelation': 'Search {resource}',
  'ui.form.loadMore': 'Load more',
  'ui.form.relationLoading': 'Loading…',
  'ui.form.widgetError': 'This field cannot be displayed. The other fields can still be saved.',
  // UI: app shell (StrutvaneApp)
  'ui.app.skip': 'Skip to content',
  'ui.app.nav': 'Main navigation',
  'ui.app.home': 'Home',
  'ui.app.welcome': 'Welcome to {app}',
  'ui.app.chooseSection': 'Choose a section to get started.',
  'ui.app.loading': 'Loading…',
  'ui.app.notFound': 'This page does not exist, or you do not have access to it.',
  'ui.app.forbidden': 'You do not have permission to see this.',
  'ui.app.signIn': 'Sign in',
  'ui.app.signInTitle': 'Sign in to {app}',
  'ui.app.email': 'Email',
  'ui.app.password': 'Password',
  'ui.app.signingIn': 'Signing in…',
  'ui.app.invalidCredentials': 'The email or password is wrong.',
  'ui.app.tooManyAttempts': 'Too many attempts. Try again in {seconds} seconds.',
  // Sign-in, second step: the account has two-factor authentication on (auth `two_factor_required`).
  'ui.app.twoFactor.codeIntro': 'Enter the code from your authenticator app to finish signing in.',
  'ui.app.twoFactor.recoveryIntro':
    'Enter one of your recovery codes to finish signing in. Each code works only once.',
  'ui.app.twoFactor.code': 'Authentication code',
  'ui.app.twoFactor.recoveryCode': 'Recovery code',
  'ui.app.twoFactor.submit': 'Verify',
  'ui.app.twoFactor.verifying': 'Verifying…',
  'ui.app.twoFactor.useRecovery': 'Use a recovery code instead',
  'ui.app.twoFactor.useCode': 'Use your authenticator app instead',
  'ui.app.twoFactor.back': 'Back to sign in',
  'ui.app.twoFactor.invalidCode': 'That code is wrong or has expired. Please try again.',
  'ui.app.twoFactor.expired': 'The sign-in took too long. Please enter your password again.',
  'ui.app.twoFactor.unsupported':
    'This account uses two-factor authentication, which this sign-in screen cannot ask for. Contact your administrator.',
  'ui.app.signOut': 'Sign out',
  'ui.app.signOutFailed': 'Could not sign out. You are still signed in; please try again.',
  'ui.app.workspace': 'Workspace',
  'ui.app.chooseWorkspace': 'Choose a workspace',
  'ui.app.switchFailed': 'Could not switch the workspace. Please try again.',
  'ui.app.noWorkspace':
    'Your account is not a member of any workspace yet. Ask an owner to add you.',
  'ui.app.sessionExpired': 'Your session has ended. Please sign in again.',
  'ui.app.manifestFailed': 'The app could not load its screens. Please reload.',
  'ui.app.related': '{relation}',
  // UI: problems (RFC-0003 §4)
  'ui.problem.server': 'Something went wrong on our side. Your changes are kept.',
  'ui.problem.reference': 'Reference: {traceId}.',
  'ui.problem.network':
    'You appear to be offline. Your changes are kept; try again when you are back online.',
  'ui.problem.unavailable':
    'The service is temporarily unavailable. Your changes are kept; please try again shortly.',
  // Shown for a problem without a server-provided `detail` (keyed by problem code).
  // Codes are matched without regard to case (decision #68: lowercase snake_case).
  'ui.problem.code.validation_failed': 'Please correct the highlighted fields.',
  'ui.problem.code.unauthenticated':
    'Your session has expired. Sign in again; your changes are kept.',
  'ui.problem.code.forbidden': 'You do not have permission to do this.',
  'ui.problem.code.not_found': 'This record no longer exists.',
  'ui.problem.code.conflict': 'This change conflicts with the current state of the record.',
  'ui.problem.code.stale_record': 'Someone else changed this record. Reload to see their changes.',
  'ui.problem.code.rate_limited': 'Too many requests. Please wait a moment and try again.',
  'ui.problem.code.payload_too_large': 'This request is too large to send.',
  'ui.problem.code.write_cancelled':
    'This change was stopped by a rule in the app before it was saved, so nothing changed. Check the values, or ask an administrator which rule applies.',
  'ui.problem.code.csrf_token_mismatch':
    'This page has expired. Reload the page and try again; your changes are kept.',
  // UI: list conveniences (v2)
  'ui.list.showingRange': 'Showing {from}–{to} of {total} {resource}',
  'ui.list.showingRangeCapped': 'Showing {from}–{to} of more than {total} {resource}',
  'ui.list.showingRangeOpen': 'Showing {from}–{to} {resource}',
  'ui.list.page': 'Page {page}',
  'ui.list.pageSize': 'Rows per page',
  'ui.list.tableRegion': '{resource} table',
  'ui.list.columns': 'Columns',
  'ui.list.compact': 'Compact rows',
  'ui.list.clearAll': 'Clear all',
  'ui.list.searchChip': 'Search: {text}',
  'ui.list.removeSearch': 'Remove search: {text}',
  'ui.list.emptyNoFilters': 'No {resource} yet.',
  'ui.list.deleted': '{title} was deleted.',
  'ui.list.undo': 'Undo',
  'ui.list.restored': '{title} was restored.',
  'ui.list.restoreFailed': 'Could not restore {title}.',
  'ui.list.dismiss': 'Dismiss',
  // UI: delete confirmation
  'ui.delete.title': 'Delete {title}?',
  'ui.delete.soft': '{title} moves to deleted records. You can undo this right after.',
  'ui.delete.permanent': 'This permanently deletes {title}. It cannot be undone.',
  'ui.delete.typeToConfirm': 'Type {title} to confirm',
  'ui.delete.confirm': 'Delete',
  'ui.delete.cancel': 'Cancel',
  // UI: forms (v2)
  'ui.form.unsavedTitle': 'Leave without saving?',
  'ui.form.unsavedBody': 'Your changes to this form will be lost.',
  'ui.form.keepEditing': 'Keep editing',
  'ui.form.discard': 'Discard changes',
  'ui.form.signInAgain': 'Your session has ended. Sign in again, then save: your changes are kept.',
  // UI: navigation, palette, shortcuts, theme (v2)
  'ui.nav.back': 'Back',
  'ui.nav.backTo': 'Back to {page}',
  'ui.nav.breadcrumbs': 'Breadcrumb',
  'ui.nav.openMenu': 'Open menu',
  'ui.nav.closeMenu': 'Close menu',
  'ui.nav.close': 'Close',
  'ui.palette.open': 'Search and commands',
  'ui.palette.label': 'Search screens, records and commands',
  'ui.palette.screens': 'Screens',
  'ui.palette.actions': 'Actions',
  'ui.palette.records': 'Records',
  'ui.palette.empty': 'Nothing matches “{query}”.',
  'ui.palette.searching': 'Searching…',
  'ui.palette.newRecord': 'New {resource}',
  'ui.palette.theme': 'Use the {theme} theme',
  'ui.shortcuts.title': 'Keyboard shortcuts',
  'ui.shortcuts.palette': 'Open search and commands',
  'ui.shortcuts.home': 'Go to the home page',
  'ui.shortcuts.new': 'New record (on a list)',
  'ui.shortcuts.edit': 'Edit the record (on a record page)',
  'ui.shortcuts.help': 'Show this list',
  'ui.shortcuts.back': 'Go back',
  'ui.shortcuts.close': 'Close',
  'ui.theme.label': 'Theme',
  'ui.theme.light': 'light',
  'ui.theme.dark': 'dark',
  'ui.theme.system': 'system',
  'ui.app.account': 'Account',
  'ui.app.signInAgainTitle': 'Sign in again',
  // UI: account flows driven by @strutvane/auth
  'ui.impersonation.banner': 'You are using the app as {user}. Signed in by {admin}.',
  'ui.impersonation.leave': 'Leave impersonation',
  'ui.impersonation.leaving': 'Leaving…',
  'ui.impersonation.left':
    'You left the impersonation and were signed out. Sign in again to continue as yourself.',
  'ui.impersonation.leaveFailed':
    'Could not leave the impersonation. You are still using the app as {user}; please try again.',
  // UI: the user menu, the workspace switcher, the profile and security pages
  'ui.userMenu.button': '{name}: account menu',
  'ui.userMenu.buttonNoName': 'Account menu',
  'ui.userMenu.signedInAs': 'Signed in as',
  'ui.userMenu.roles': '{count, plural, one {Role} other {Roles}}: {roles}',
  'ui.userMenu.noRole': 'No role',
  'ui.userMenu.workspace': 'Workspace: {name}',
  'ui.userMenu.workspaceWithRoles': 'Workspace: {name} ({roles})',
  'ui.userMenu.noWorkspace': 'No workspace chosen',
  'ui.userMenu.impersonatedBy': 'Signed in by {admin} (impersonation)',
  'ui.userMenu.profile': 'Profile',
  'ui.userMenu.security': 'Security',
  'ui.userMenu.theme': 'Theme',
  'ui.userMenu.themeChoice': '{theme, select, light {Light} dark {Dark} other {System}}',
  'ui.workspace.switch': 'Switch workspace',
  'ui.workspace.search': 'Search workspaces',
  'ui.workspace.list': 'Workspaces',
  'ui.workspace.current': 'current',
  'ui.workspace.switching': 'Switching…',
  'ui.workspace.noMatch': 'No workspace matches “{query}”.',
  'ui.workspace.capped': 'Showing {shown} of {total}. Type to narrow the list.',
  'ui.account.loading': 'Loading your account…',
  'ui.account.unavailable': 'Your account details are not available from this server.',
  'ui.account.failed': 'Could not load your account. Please reload the page.',
  'ui.account.notAvailable': 'This is not available in this app.',
  'ui.account.cancel': 'Cancel',
  'ui.account.copy': 'Copy',
  'ui.account.copied': 'Copied.',
  'ui.account.never': 'never',
  'ui.profile.title': 'Profile',
  'ui.profile.details': 'Your account',
  'ui.profile.name': 'Name',
  'ui.profile.email': 'Email',
  'ui.profile.verified': 'Verified',
  'ui.profile.unverified': 'Not verified',
  'ui.profile.resend': 'Send the verification email again',
  'ui.profile.resending': 'Sending…',
  'ui.profile.resent': 'We sent a new verification link to {email}.',
  'ui.profile.roles': 'Roles',
  'ui.profile.platformRoles': 'Across the app',
  'ui.profile.workspaceRoles': 'In {workspace}',
  'ui.profile.noRoles': 'None',
  'ui.profile.workspaces': 'Your workspaces',
  'ui.profile.securityHint':
    'Your password, two-factor authentication, passkeys, sessions and API tokens are on the Security page.',
  'ui.profile.securityLink': 'Go to Security',
  'ui.security.title': 'Security',
  'ui.security.impersonating':
    'Security settings are hidden while you use the app as {user}. Sign in as yourself to change them.',
  'ui.security.password.title': 'Password',
  'ui.security.password.intro':
    'Changing your password signs you out on every other device and revokes your API tokens.',
  'ui.security.password.current': 'Current password',
  'ui.security.password.new': 'New password',
  'ui.security.password.confirm': 'Confirm the new password',
  'ui.security.password.submit': 'Change password',
  'ui.security.password.saving': 'Changing…',
  'ui.security.password.wrong': 'The current password is wrong.',
  'ui.security.password.changed': 'Your password was changed. Your other devices were signed out.',
  'ui.security.twoFactor.title': 'Two-factor authentication',
  'ui.security.twoFactor.on': 'On',
  'ui.security.twoFactor.off': 'Off',
  'ui.security.twoFactor.introOff':
    'Add a second step to signing in: a code from an authenticator app on your phone.',
  'ui.security.twoFactor.introOn': 'Signing in asks for a code from your authenticator app.',
  'ui.security.twoFactor.enable': 'Set up two-factor authentication',
  'ui.security.twoFactor.starting': 'Starting…',
  'ui.security.twoFactor.scan':
    'Scan this QR code with your authenticator app, or type the setup key into it. Then enter the 6-digit code the app shows.',
  'ui.security.twoFactor.qr': 'QR code of the setup key for your authenticator app',
  'ui.security.twoFactor.key': 'Setup key',
  'ui.security.twoFactor.openApp': 'Open in an authenticator app on this device',
  'ui.security.twoFactor.code': 'Code from the app',
  'ui.security.twoFactor.confirm': 'Turn on',
  'ui.security.twoFactor.confirming': 'Checking…',
  'ui.security.twoFactor.recoveryTitle': 'Recovery codes',
  'ui.security.twoFactor.recoveryIntro':
    'Keep these codes somewhere safe. Each one signs you in once if you lose your phone. They are shown only now.',
  'ui.security.twoFactor.saved': 'I have saved them',
  'ui.security.twoFactor.regenerate': 'New recovery codes',
  'ui.security.twoFactor.regenerateTitle': 'Replace your recovery codes?',
  'ui.security.twoFactor.regenerateDescription': 'Your current recovery codes will stop working.',
  'ui.security.twoFactor.disable': 'Turn off',
  'ui.security.twoFactor.disableTitle': 'Turn off two-factor authentication?',
  'ui.security.twoFactor.disableDescription': 'Signing in will only ask for your password.',
  'ui.security.twoFactor.enabled': 'Two-factor authentication is on.',
  'ui.security.twoFactor.disabled': 'Two-factor authentication is off.',
  'ui.security.sessions.title': 'Browser sessions',
  'ui.security.sessions.intro': 'Where you are signed in. Sign out anything you do not recognise.',
  'ui.security.sessions.current': 'This browser',
  'ui.security.sessions.impersonated': 'Opened by an administrator',
  'ui.security.sessions.unknownDevice': 'Unknown device',
  'ui.security.sessions.lastSeen': 'Last active {time}',
  'ui.security.sessions.revoke': 'Sign out',
  'ui.security.sessions.revokeLabel': 'Sign out {device}, last active {time}',
  'ui.security.sessions.revokeOthers': 'Sign out other sessions',
  'ui.security.sessions.revokedOthers':
    '{count, plural, =0 {No other sessions were open.} one {# other session was signed out.} other {# other sessions were signed out.}}',
  'ui.security.sessions.revoked': 'That session was signed out.',
  'ui.security.tokens.title': 'API tokens',
  'ui.security.tokens.intro': 'Tokens let scripts and other apps use the API as you.',
  'ui.security.tokens.name': 'Token name',
  'ui.security.tokens.create': 'Create token',
  'ui.security.tokens.creating': 'Creating…',
  'ui.security.tokens.created': 'Copy your new token now. It is shown only once.',
  'ui.security.tokens.revoke': 'Revoke',
  'ui.security.tokens.revokeLabel': 'Revoke {name}',
  'ui.security.tokens.revokeTitle': 'Revoke {name}?',
  'ui.security.tokens.revokeDescription': 'Anything using this token stops working at once.',
  'ui.security.tokens.revoked': 'The token was revoked.',
  'ui.security.tokens.empty': 'No tokens yet.',
  'ui.security.tokens.lastUsed': 'Last used {time}',
  'ui.security.tokens.expires': 'Expires {time}',
  'ui.security.passkeys.title': 'Passkeys',
  'ui.security.passkeys.intro':
    'Sign in with your fingerprint, face or device PIN instead of a password.',
  'ui.security.passkeys.add': 'Add a passkey',
  'ui.security.passkeys.adding': 'Waiting for your device…',
  'ui.security.passkeys.added': 'The passkey was added.',
  'ui.security.passkeys.cancelled': 'No passkey was added.',
  'ui.security.passkeys.unsupported': 'This browser cannot create passkeys.',
  'ui.security.passkeys.remove': 'Remove',
  'ui.security.passkeys.removeLabel': 'Remove {name}',
  'ui.security.passkeys.removeTitle': 'Remove {name}?',
  'ui.security.passkeys.removeDescription': 'You will no longer be able to sign in with it.',
  'ui.security.passkeys.removed': 'The passkey was removed.',
  'ui.security.passkeys.empty': 'No passkeys yet.',
  'ui.security.passkeys.lastUsed': 'Last used {time}',
  'ui.problem.code.last_sign_in_method':
    'This is your only way to sign in. Add a password or another passkey first, then remove this one.',
  'ui.problem.code.password_confirmation_required': 'Confirm your password to continue.',
  'ui.confirmPassword.title': 'Confirm your password',
  'ui.confirmPassword.description': 'For your security, confirm your password to continue.',
  'ui.confirmPassword.submit': 'Confirm',
  'ui.confirmPassword.confirming': 'Confirming…',
  'ui.confirmPassword.cancel': 'Cancel',
  'ui.confirmPassword.wrong': 'The password is wrong. Please try again.',
  'ui.verifyEmail.title': 'Confirm your email address',
  'ui.verifyEmail.intro': 'Select the button to confirm that this email address is yours.',
  'ui.verifyEmail.submit': 'Confirm my email address',
  'ui.verifyEmail.verifying': 'Confirming…',
  'ui.verifyEmail.verified': 'Your email address is confirmed.',
  'ui.verifyEmail.setPassword':
    'Your email address is confirmed. For your security, choose a new password to finish.',
  'ui.verifyEmail.choosePassword': 'Choose a password',
  'ui.verifyEmail.continue': 'Continue',
  'ui.verifyEmail.invalid': 'This link is not valid. Sign in and ask for a new one.',
  'ui.verifyEmail.expired': 'This link has expired. Sign in and ask for a new one.',
  'ui.forgotPassword.link': 'Forgot your password?',
  'ui.forgotPassword.title': 'Reset your password',
  'ui.forgotPassword.intro':
    'Enter the email address of your account and we will send you a link to choose a new password.',
  'ui.forgotPassword.submit': 'Send the link',
  'ui.forgotPassword.sending': 'Sending…',
  'ui.forgotPassword.sent':
    'If an account exists for that email address, we have sent it a link to reset the password. Check your inbox and your spam folder.',
  'ui.forgotPassword.invalidEmail': 'Enter a valid email address.',
  'ui.forgotPassword.unavailable':
    'Password reset is not available here. Ask your administrator for help.',
  'ui.forgotPassword.backToSignIn': 'Back to sign in',
  'ui.resetPassword.title': 'Choose a new password',
  'ui.resetPassword.password': 'New password',
  'ui.resetPassword.confirm': 'Confirm the new password',
  'ui.resetPassword.submit': 'Change password',
  'ui.resetPassword.saving': 'Changing…',
  'ui.resetPassword.mismatch': 'The two passwords do not match.',
  'ui.resetPassword.invalidLink':
    'This password reset link is not valid or has expired. Ask for a new link.',
  'ui.resetPassword.requestNew': 'Ask for a new link',
  'ui.resetPassword.rejected': 'Choose a different password.',
  'ui.resetPassword.done':
    'Your password was changed and you were signed out everywhere. Sign in again with the new password.',
  'ui.resetPassword.issue.required': 'Enter a new password.',
  'ui.resetPassword.issue.too_short': 'This password is too short. Choose a longer one.',
  'ui.resetPassword.issue.too_long': 'This password is too long. Choose a shorter one.',
  'ui.resetPassword.issue.compromised':
    'This password has appeared in a data breach. Choose another one.',
  'ui.resetPassword.issue.check_unavailable':
    'The password could not be checked right now. Please try again in a moment.',
  'ui.detail.fields': 'Details',
  // UI: many-to-many links on detail and edit screens (RFC-0011 §3)
  'ui.links.loading': 'Loading {relation}…',
  'ui.links.loadFailed': 'Could not load {relation}. Please retry.',
  'ui.links.empty': 'No {relation} linked yet.',
  'ui.links.count': '{count, plural, =0 {No links} one {# link} other {# links}}',
  'ui.links.showMore': 'Show more',
  'ui.links.hidden': 'hidden record',
  'ui.links.saveNote': 'Adding or removing a link saves it at once, without the Save button.',
  'ui.links.search': 'Search {resource} to link',
  'ui.links.pick': 'Choose a record to link',
  'ui.links.picker': 'Record to link to {relation}',
  'ui.links.add': 'Add link',
  'ui.links.adding': 'Adding…',
  'ui.links.added': '{title} was linked.',
  'ui.links.remove': 'Remove',
  'ui.links.removeNamed': 'Remove {title} from {relation}',
  'ui.links.removed': '{title} was unlinked.',
  'ui.links.confirmTitle': 'Remove {title} from {relation}?',
  'ui.links.confirmBody': 'Only the link is removed, at once. {title} itself is not deleted.',
  'ui.links.confirm': 'Remove link',
  'ui.links.cancel': 'Cancel',
  'ui.links.addFailed': 'Could not add the link.',
  'ui.links.removeFailed': 'Could not remove the link.',
  'ui.links.duplicate': 'This record is already linked.',
  'ui.links.targetMissing': 'The chosen record no longer exists, or you cannot see it.',
  'ui.links.forbidden': 'You do not have permission to change these links.',
  'ui.links.gone': 'This link was already removed.',
  // UI: admin screens of add-ons (RFC-0016); the add-on supplies titles and labels itself
  'ui.screen.empty': 'Nothing here yet.',
  'ui.screen.emptyFiltered': 'Nothing matches these filters.',
  'ui.screen.clearFilters': 'Clear filters',
  'ui.screen.filters': 'Filters',
  'ui.screen.applyFilters': 'Apply filters',
  'ui.screen.filterAny': 'Any',
  'ui.screen.tabs': '{screen} views',
  'ui.screen.tableRegion': '{screen} table',
  'ui.screen.showing': '{count, plural, =0 {No entries} one {# entry} other {# entries}}',
  'ui.screen.loadOlder': 'Load older',
  'ui.screen.loadMore': 'Load more',
  'ui.screen.loading': 'Loading…',
  'ui.screen.autoRefresh': 'Updates every {seconds} seconds while this page is open.',
  'ui.screen.skipped': 'More new entries arrived than this page shows at once.',
  'ui.screen.showLatest': 'Show the latest',
  'ui.screen.capped':
    'Showing the latest {count, plural, other {# entries}}. Use the filters to find older ones.',
  'ui.screen.newEntries': '{count, plural, one {# new entry} other {# new entries}}',
  'ui.screen.actions': 'Actions',
  'ui.screen.open': 'Details',
  'ui.screen.openNamed': 'Show details of {row}',
  'ui.screen.detail': 'Details',
  'ui.screen.closeDetail': 'Close details',
  'ui.screen.rowGone': 'This entry no longer exists.',
  'ui.screen.rowInvalid': 'This entry cannot be opened.',
  'ui.screen.related': 'Related',
  'ui.screen.copy': 'Copy',
  'ui.screen.copyNamed': 'Copy {field}',
  'ui.screen.copied': 'Copied.',
  'ui.screen.showMore': 'Show more',
  'ui.screen.items': '{count, plural, one {# item} other {# items}}',
  'ui.screen.retry': 'Retry',
  'ui.screen.timeRange': 'Time range',
  'ui.screen.allTime': 'All time',
  'ui.screen.period': 'Period',
  'ui.screen.periodNamed': 'Period for {widget}',
  'ui.screen.periodValue':
    '{unit, select, h {{count, plural, one {Last hour} other {Last # hours}}} d {{count, plural, one {Last day} other {Last # days}}} w {{count, plural, one {Last week} other {Last # weeks}}} m {{count, plural, one {Last month} other {Last # months}}} y {{count, plural, one {Last year} other {Last # years}}} other {{period}}}',
  'ui.screen.noWidgets': 'There is nothing on this dashboard you can see.',
  'ui.screen.noData': 'No data for this period.',
  'ui.screen.widgetError': 'This widget could not be shown.',
  'ui.screen.changeUp': 'Up {percent} on the previous period',
  'ui.screen.changeDown': 'Down {percent} on the previous period',
  'ui.screen.changeFlat': 'No change on the previous period',
  'ui.screen.andMore': 'and more',
  'ui.screen.chartData': '{widget}: data',
  'ui.screen.bucket': 'Period starting',
  'ui.screen.group': 'Group',
  'ui.screen.value': 'Value',
  'ui.screen.noValue': '(none)',
  // Boards and calendars (hub RFC-0037 §5.3, §5.4). The `resource-views.client.*` keys are the
  // ones RFC-0037 names (the add-on's own catalog uses them too), so an app translates both with
  // one key. Placeholder values (a card's title, a server's reason) arrive as plain text.
  'resource-views.client.instructions':
    'Press Space or Enter to pick up. Use the arrow keys to move, Space or Enter to drop, Escape to cancel.',
  'resource-views.client.lifted':
    'Picked up {title}. It is in {lane}, position {position} of {count}.',
  'resource-views.client.over': '{title}: {lane}, position {position} of {count}.',
  'resource-views.client.dropped': 'Moved {title} to {lane}, position {position} of {count}.',
  'resource-views.client.cancelled': 'Move cancelled. {title} is back in {lane}.',
  'resource-views.client.event_lifted': 'Picked up {title}, on {when}.',
  'resource-views.client.event_over': '{title}: {when}.',
  'resource-views.client.event_dropped': 'Rescheduled {title} to {when}.',
  'resource-views.client.event_cancelled': 'Reschedule cancelled. {title} stays on {when}.',
  'resource-views.client.failed': '{title} could not be moved: {reason}',
  'resource-views.client.failed_generic':
    '{title} could not be moved. Your change was undone; try again.',
  'resource-views.client.gone': '{title} was removed or is no longer visible to you.',
  'resource-views.client.stale': 'Someone else changed this list. It was reloaded.',
  'resource-views.client.throttled':
    'Too many changes at once. {title} was put back; try again in {seconds, plural, one {# second} other {# seconds}}.',
  'resource-views.client.signed_out': 'Your session ended. Sign in again to keep working.',
  'resource-views.client.retry': 'Try again',
  'resource-views.client.move_to': 'Move to…',
  'resource-views.client.reschedule': 'Reschedule…',
  'resource-views.client.load_more': 'Load more',
  'resource-views.client.lane_count': '{count, plural, one {# card} other {# cards}}',
  'resource-views.client.too_crowded':
    'This lane is too crowded to reorder here. Renumber its positions, then try again.',
  'resource-views.client.too_deep': 'This lane has more cards than can be shown. Narrow the board.',
  'resource-views.client.truncated': 'There are more events than shown. Narrow the range.',
  'resource-views.client.empty_lane': 'No cards',
  'ui.resourceView.notAvailable': 'This view is not available to you.',
  'ui.resourceView.loading': 'Loading…',
  'ui.resourceView.loadFailed': 'Could not load {name}.',
  'ui.resourceView.moveNamed': 'Move to… {title}',
  'ui.resourceView.moveChoices': 'Lanes for {title}',
  'ui.resourceView.dropHere': 'Drop here',
  'ui.resourceView.moving': 'Saving…',
  'ui.resourceView.close': 'Close',
  'ui.resourceView.previous': 'Previous',
  'ui.resourceView.next': 'Next',
  'ui.resourceView.previousMonth': 'Previous month',
  'ui.resourceView.nextMonth': 'Next month',
  'ui.resourceView.previousWeek': 'Previous week',
  'ui.resourceView.nextWeek': 'Next week',
  'ui.resourceView.today': 'Today',
  'ui.resourceView.views': 'Calendar view',
  'ui.resourceView.month': 'Month',
  'ui.resourceView.week': 'Week',
  'ui.resourceView.timeZone': 'Times in {zone}',
  'ui.resourceView.day': '{date}, {count, plural, =0 {no events} one {# event} other {# events}}',
  'ui.resourceView.noEvents': 'No events',
  'ui.resourceView.rescheduleNamed': 'Reschedule… {title}',
  'ui.resourceView.newStart': 'New start',
  'ui.resourceView.save': 'Save',
  'ui.resourceView.invalidDate': 'Enter a valid date and time.',
  'ui.resourceView.viewModes': 'Views of {resource}',
  'ui.resourceView.table': 'Table',
  // UI: cells
  'ui.cell.empty': '—',
  'ui.cell.error': 'Cannot display this value',
  // A belongsTo title (issue #60): never the bare id as if it were the title.
  'ui.cell.relationLoading': 'Loading…',
  'ui.cell.relationFailed': '#{id} (name could not load)',
  'ui.cell.relationMissing': '#{id} (not available)',
  'ui.cell.yes': 'Yes',
  'ui.cell.no': 'No',
})

// ─── Parsing ─────────────────────────────────────────────────────────────────────────────────────

type Node =
  | { readonly kind: 'text'; readonly value: string }
  | { readonly kind: 'arg'; readonly name: string }
  | { readonly kind: 'pound' }
  | {
      readonly kind: 'plural' | 'select'
      readonly name: string
      readonly cases: ReadonlyMap<string, readonly Node[]>
    }

class ParseError extends Error {}

/** Recursive-descent parser for the supported subset. Throws ParseError on malformed input. */
class Parser {
  private pos = 0
  private readonly src: string
  constructor(src: string) {
    this.src = src
  }

  parse(): Node[] {
    const nodes = this.nodes(false, false)
    if (this.pos !== this.src.length) throw new ParseError('unexpected }')
    return nodes
  }

  /** Parse until end of input, or until a `}` when inside a plural/select case. */
  private nodes(inCase: boolean, inPlural: boolean): Node[] {
    const out: Node[] = []
    let text = ''
    const flush = () => {
      if (text) out.push({ kind: 'text', value: text })
      text = ''
    }
    while (this.pos < this.src.length) {
      const ch = this.src[this.pos]
      if (ch === "'") {
        // ICU quoting: '' → ', '{…}' → literal text.
        if (this.src[this.pos + 1] === "'") {
          text += "'"
          this.pos += 2
          continue
        }
        const next = this.src[this.pos + 1]
        if (next === '{' || next === '}' || (inPlural && next === '#')) {
          const end = this.src.indexOf("'", this.pos + 1)
          if (end < 0) throw new ParseError('unterminated quote')
          text += this.src.slice(this.pos + 1, end)
          this.pos = end + 1
          continue
        }
        text += ch
        this.pos++
        continue
      }
      if (ch === '}') {
        if (!inCase) throw new ParseError('unexpected }')
        break
      }
      if (ch === '#' && inPlural) {
        flush()
        out.push({ kind: 'pound' })
        this.pos++
        continue
      }
      if (ch === '{') {
        flush()
        out.push(this.argument())
        continue
      }
      text += ch
      this.pos++
    }
    flush()
    return out
  }

  private argument(): Node {
    this.pos++ // {
    const name = this.identifier()
    this.space()
    if (this.src[this.pos] === '}') {
      this.pos++
      return { kind: 'arg', name }
    }
    if (this.src[this.pos] !== ',') throw new ParseError('expected , or }')
    this.pos++
    this.space()
    const type = this.identifier()
    if (type !== 'plural' && type !== 'select') throw new ParseError(`unsupported type ${type}`)
    this.space()
    if (this.src[this.pos] !== ',') throw new ParseError('expected ,')
    this.pos++
    const cases = new Map<string, readonly Node[]>()
    for (;;) {
      this.space()
      if (this.src[this.pos] === '}') {
        this.pos++
        break
      }
      const key = this.caseKey()
      this.space()
      if (this.src[this.pos] !== '{') throw new ParseError('expected { after case key')
      this.pos++
      cases.set(key, this.nodes(true, type === 'plural'))
      if (this.src[this.pos] !== '}') throw new ParseError('unterminated case')
      this.pos++
    }
    if (!cases.has('other')) throw new ParseError('plural/select needs an "other" case')
    return { kind: type, name, cases }
  }

  private identifier(): string {
    const m = /^[A-Za-z_][\w.-]*/.exec(this.src.slice(this.pos))
    if (!m) throw new ParseError('expected identifier')
    this.pos += m[0].length
    return m[0]
  }

  private caseKey(): string {
    const m = /^(=\d+|[A-Za-z_][\w-]*)/.exec(this.src.slice(this.pos))
    if (!m) throw new ParseError('expected case key')
    this.pos += m[0].length
    return m[0]
  }

  private space(): void {
    while (this.pos < this.src.length && /\s/.test(this.src[this.pos] ?? '')) this.pos++
  }
}

// Parsed templates are cached: catalogs are small and the same messages render repeatedly.
const cache = new Map<string, readonly Node[] | null>()
const CACHE_LIMIT = 1000

function parseTemplate(template: string): readonly Node[] | null {
  const hit = cache.get(template)
  if (hit !== undefined) return hit
  let nodes: readonly Node[] | null
  try {
    nodes = new Parser(template).parse()
  } catch {
    nodes = null
  }
  if (cache.size >= CACHE_LIMIT) cache.clear()
  cache.set(template, nodes)
  return nodes
}

// ─── Rendering ───────────────────────────────────────────────────────────────────────────────────

function render(
  nodes: readonly Node[],
  params: MessageParams,
  locale: string,
  pound: number | undefined,
): string {
  let out = ''
  for (const node of nodes) {
    switch (node.kind) {
      case 'text':
        out += node.value
        break
      case 'pound':
        out += pound === undefined ? '#' : formatNumber(pound, locale)
        break
      case 'arg':
        out += Object.hasOwn(params, node.name) ? String(params[node.name]) : `{${node.name}}`
        break
      case 'plural': {
        const raw = params[node.name]
        const n = typeof raw === 'number' ? raw : Number(raw)
        if (!Object.hasOwn(params, node.name) || !Number.isFinite(n)) {
          out += `{${node.name}}`
          break
        }
        const exact = node.cases.get(`=${n}`)
        const branch = exact ?? node.cases.get(pluralCategory(n, locale)) ?? node.cases.get('other')
        out += branch ? render(branch, params, locale, n) : ''
        break
      }
      case 'select': {
        const value = Object.hasOwn(params, node.name) ? String(params[node.name]) : undefined
        const branch =
          (value !== undefined ? node.cases.get(value) : undefined) ?? node.cases.get('other')
        out += branch ? render(branch, params, locale, pound) : ''
        break
      }
    }
  }
  return out
}

function pluralCategory(n: number, locale: string): string {
  try {
    return new Intl.PluralRules(locale).select(n)
  } catch {
    return new Intl.PluralRules('en').select(n)
  }
}

function formatNumber(n: number, locale: string): string {
  try {
    return new Intl.NumberFormat(locale).format(n)
  } catch {
    return String(n)
  }
}

/** Fallback when a template does not parse: plain `{name}` substitution, never a throw. */
function naiveFormat(template: string, params: MessageParams): string {
  return template.replace(/\{(\w+)\}/g, (whole, key: string) =>
    Object.hasOwn(params, key) ? String(params[key]) : whole,
  )
}

/** Render a template string with parameters. Never throws. */
export function formatTemplate(
  template: string,
  params: MessageParams = {},
  locale = 'en',
): string {
  const nodes = parseTemplate(template)
  return nodes ? render(nodes, params, locale, undefined) : naiveFormat(template, params)
}

/**
 * Render a message from a catalog. Unknown codes fall back to the `unknown` message (or the code
 * itself for UI keys), so the UI never crashes on a code it does not know.
 */
export function formatMessage(
  catalog: MessageCatalog,
  code: string,
  params: MessageParams = {},
  locale = 'en',
): string {
  const template =
    catalog[code] ??
    (code.startsWith('ui.') ? code : (catalog['unknown'] ?? '{attribute} is invalid.'))
  return formatTemplate(template, params, locale)
}

/** Does a template parse with the supported syntax? Used by catalog checks (`sv lang:check`). */
export function isValidTemplate(template: string): boolean {
  return parseTemplate(template) !== null
}
