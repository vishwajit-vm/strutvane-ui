<div align="center">

# Strutvane UI

**The behaviour of the Strutvane admin: auto CRUD screens, the sidebar, the command palette, shortcuts and every UX convenience, rendered from the resource manifest through a design you choose.**

[![npm](https://img.shields.io/npm/v/@strutvane/ui)](https://www.npmjs.com/package/@strutvane/ui)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Part of Strutvane](https://img.shields.io/badge/ecosystem-Strutvane-1f3a5f)](https://github.com/vishwajit-vm/strutvane)

</div>

> [!NOTE]
> **Status: released as plain 0.x on npm (see the badge); API changes are listed in the [CHANGELOG](CHANGELOG.md).** v2 splits the UI into behaviour (this package) and look (a design package: Crisp, Vivid, or your own). Upgrading from 0.1? Read [docs/migrating-from-v1.md](docs/migrating-from-v1.md).

## What it is

Strutvane UI is part of **[Strutvane](https://github.com/vishwajit-vm/strutvane)**, a TypeScript framework and package ecosystem for enterprise B2B applications: declare models, run one command, get migrations, a secured CRUD API, auth, RBAC, tenancy and a complete UI.

This package is that UI's **behaviour**. It reads the resource manifest (`GET /.well-known/strutvane.json`) and draws a list, detail, create and edit page for every resource, plus the sidebar, with zero per-resource code. It has **no look of its own**: every pixel comes from a **design** (`defineDesign()`), so switching from Crisp to Vivid changes every screen without touching one. It talks to the backend only over HTTP.

## Installation

A new app gets this package from `npm create strutvane`, which also installs the framework and a design. To add it to an existing app:

```bash
npm install @strutvane/ui
```

It needs the peer **`@strutvane/framework` `^0.5.0 || ^0.6.0 || ^0.7.0 || ^0.8.0`** (framework 0.5, 0.6, 0.7 or 0.8), React 19 and a design such as `@strutvane/design-crisp`.

## Entry points

| Import | Contents | Needs React? |
|---|---|---|
| `@strutvane/ui/react` | `<StrutvaneApp>` (the whole admin), `<StrutvaneProvider>`, `<ResourceList>`, `<ResourceForm>`, `<ResourceDetail>`, `<CommandPalette>`, `<ModalDialog>`, widgets, cells, hooks | Yes |
| `@strutvane/ui/design` | The Design contract: `defineDesign()`, `<DesignProvider>`, tokens, slot prop types, `designStylesheet()` | Yes (the provider) |
| `@strutvane/ui/design/plain` | `plain`: the neutral fallback design | Yes |
| `@strutvane/ui/testing` | `designConformance()` (vitest) and the reference app | Yes, plus vitest and axe-core |
| `@strutvane/ui/core`, `@strutvane/ui` | Manifest client, list-query URL format, filter builder, validation, problems, messages, HTTP and session clients (with the CSRF header), the step-up retry, the sidebar model, the shortcut rule, list preferences | No |

Peer dependencies: **`@strutvane/framework`** (required: the shared contracts live in `@strutvane/framework/contracts`), React 19 and the TanStack packages for `./react`, vitest and axe-core for `./testing`. Node `>=24.3`.

## Quick start

```tsx
import { StrutvaneApp, type RouteDefinition } from '@strutvane/ui/react'
import { crisp } from '@strutvane/design-crisp'

const routes: RouteDefinition[] = [{ path: '/reports', title: 'Reports', element: <Reports /> }]

export function App() {
  return (
    <StrutvaneApp
      apiUrl="/api"
      appName="Acme"
      design={crisp}                 // default: the plain design
      brand={{ brandHue: 150 }}      // the public override tokens
      nonce={window.__cspNonce}      // with a strict CSP (decision #119)
      routes={routes}
    />
  )
}
```

| Prop | Default | |
|---|---|---|
| `apiUrl` | (required) | API base, e.g. `/api` (`VITE_API_URL`). Auth is called at `{apiUrl}/auth/*` and the manifest at the API's origin, `/.well-known/strutvane.json` (never under the API base). A relative `api` is read from the site root |
| `authUrl`, `manifestUrl` | `{apiUrl}/auth`, `{origin}/.well-known/strutvane.json` | Move one of them when the app serves it elsewhere; the others stay derived from `apiUrl` |
| `tenancy` | `true` | `false` for an app without teams: no `{auth}/tenants` request |
| `impersonation` | `true` | Ask auth for a running impersonation (`GET {auth}/user`) and show its banner; `false` never asks |
| `account` | `true` | The signed-in person's **Profile** (`/user/profile`) and **Security** (`/user/security`) pages, linked from the user menu; `false` removes both (the user menu stays). With `account` and `impersonation` both `false`, `GET {auth}/user` is never asked |
| `userMenuItems` | `[]` | Your entries in the user menu, after Profile and Security: `{ id, label, to }` (an in-app path; anything else is left out) or `{ id, label, onSelect }`, each optionally `permission`, shown only when `can(permission)` is true |
| `passwordReset` | `true` | Auth has password reset on: sign-in links to `/forgot-password`, and `/forgot-password` and `/reset-password/:token` show their screens; `false` removes all three |
| `appName` | `Strutvane` | Sidebar, document title and sign-in screen |
| `design`, `brand`, `nonce` | plain, none, none | The design, the public override tokens (`brandHue`, `fontSans`, `radius`, `density`), the CSP nonce of the injected stylesheet. Ignored inside your own `<DesignProvider>` |
| `routes` | `[]` | Your screens (`{ path, element, title?, icon?, group?, order? }`); they win over resource routes; those with a `title` join the sidebar |
| `sidebar`, `can` | none | Pages added by packages (`{ name, label, path, icon, group, order, badge?, permission }`), shown when `can(permission)` is true |
| `home` | a welcome with a link to every section | What `/` shows; signing in at `/login` lands here |
| `overrides`, `locale` | | Widgets, cells and messages (L1/L2) |
| `auth` | `true` | Use the `@strutvane/auth` session endpoints; `false` for an API without them |
| `credentials`, `headers`, `xsrf`, `fetch` | | Transport: cookie policy, extra headers, CSRF settings (`false` for bearer APIs), a custom fetch |

Routes: `/` (home), `/user/profile` and `/user/security` (the account pages, below; one of your `routes` at the same path wins), `/login` (signed out, every path shows the sign-in screen in place, so a deep link opens its page after signing in; signed in, `/login` replaces itself with `/`, unless one of your `routes` claims it), `/:resource`, `/:resource/new`, `/:resource/:key`, `/:resource/:key/edit`, where `:key` is the record's route key (a slug, decision #55) or its id, plus `/email/verify/:id/:hash` (the mailed verification link), `/forgot-password` and `/reset-password/:token` (password reset), all below.

### The user menu, Profile and Security (`@strutvane/auth`)

With auth on, the top bar ends in the **user menu** (the default; there is no bare "Sign out" button any more): a button with the person's initials and name that opens a menu (WAI-ARIA menu button: Enter, Space and the arrows open it; arrows, Home/End and a first letter move; Escape closes and puts focus back; a press outside closes). It says **who is signed in** (name and email, from `GET {auth}/user`), their **platform roles**, the **current workspace** and their role in it, and, while an admin impersonates them, "Signed in by … (impersonation)" with **Leave impersonation**. Then **Profile**, **Security**, your `userMenuItems`, the **theme** (System, Light, Dark) and **Sign out**. Role names read from the catalog key `ui.role.<name>` when you add one (`overrides.messages`), else `billing_admin` shows as "Billing admin".

```tsx
<StrutvaneApp
  apiUrl="/api"
  can={(permission) => permissions.has(permission)}
  userMenuItems={[
    { id: 'billing', label: 'Billing', to: '/billing', permission: 'billing.view' },
    { id: 'help', label: 'Help', onSelect: () => openHelp() },
  ]}
/>
```

Next to it, with teams on, the **workspace switcher** replaces the old select: the current workspace is named on the button and marked in the list; from 8 workspaces on, a search field filters by name or slug (case and accents ignored); the list is sorted with the current one first, then by name (numbers in order: Branch 2 before Branch 10), and shows at most 50 at a time with "Showing 50 of 150. Type to narrow the list." It lists the workspaces auth returns for this person (`GET {auth}/tenants`, memberships only) and switches with `POST {auth}/switch-tenant`; a platform admin who is not a member of a workspace does not see it here (auth has no cross-workspace route for that yet, strutvane-auth#72, and ui never invents one).

- **Profile** (`/user/profile`): name and email with "Verified" / "Not verified" and **Send the verification email again** (`POST {auth}/email/verification-notification`, when auth sends verification mails), the roles across the app and in the current workspace, the person's workspaces, and a link to Security. Name and email are read-only: auth 0.5.9 has no route to change them (strutvane-auth#71).
- **Security** (`/user/security`): one section per feature auth reports on (`GET {auth}/features`; an older auth without the report shows every section, and a section whose route answers 404 hides itself):
  - **Password**: current, new and confirm (checked here before sending); `PUT {auth}/user/password`; a wrong current password, auth's password rules (`weak_password` issues) and success ("your other devices were signed out") each say so on the right field.
  - **Two-factor authentication**: set up (`POST {auth}/user/two-factor-authentication`) shows a **QR code** drawn in the page (the key is never sent anywhere to be drawn), the key as text with Copy, and a link for an authenticator app on this device; the code (`POST {auth}/user/confirmed-two-factor-authentication`) turns it on and shows the **recovery codes once**. **New recovery codes** and **Turn off** ask "are you sure?" first.
  - **Passkeys**: the list, **Add a passkey** (options, then the browser's prompt, then `POST {auth}/user/passkeys`; a closed prompt adds nothing), and Remove (auth refuses removing the last way to sign in, `409 last_sign_in_method`, and the page says why). Browsers without the WebAuthn JSON helpers get a note instead of the button.
  - **Browser sessions**: where the person is signed in (device, IP, last active, "This browser", "Opened by an administrator"), Sign out one, or **Sign out other sessions**.
  - **API tokens**: create (the secret is shown **once**, with Copy), the list with last use and expiry, Revoke after a confirmation.
  - Every sensitive action goes through the password step-up below when auth answers 423. While impersonating, the page shows a notice and nothing else (auth refuses these changes then, and an admin must not read the person's sessions or tokens).

### Account flows (`@strutvane/auth`)

- **Two-factor sign-in:** for an account with two-factor authentication on, auth answers the correct password with 401 `two_factor_required` (not `invalid_credentials`), so the sign-in screen, and "sign in again", move to a second step instead of saying the password is wrong: the code from the authenticator app (`autocomplete="one-time-code"`, spaces dropped), or **Use a recovery code instead**. It sends `POST {auth}/two-factor-challenge` with `{ code }` or `{ recoveryCode }` (CSRF header), then asks `GET {auth}/me` who is signed in. A wrong code (422) keeps the step and says so; 429 shows the server's wait; an expired pending sign-in (401) goes back to the password with a reason. `createSessionClient` implements `twoFactorChallenge`; a custom `session` without it gets "this sign-in screen cannot ask for the code" for 2FA accounts. Passkeys as a second factor are not offered on this screen yet.
- **Impersonation:** while an admin uses the app as someone else, a banner says so on every page, with **Leave impersonation**. Leaving **signs out**: auth answers `DELETE {auth}/impersonate` with 204 and ends the session (no session of the admin is made from it), so the app drops every cached record and shows the sign-in screen; the admin signs in again as themselves. A leave the server did not confirm keeps the banner and says so.
- **Email verification:** the mailed link (`{appUrl}/email/verify/:id/:hash?expires&signature`) opens a screen with one button. Opening it changes nothing (mail scanners open every link); the button sends `POST {auth}/email/verify/:id/:hash?expires&signature` with the CSRF header. Expired and invalid links say so; `set-password` (the address was proven from another browser, so the earlier password was removed) links to `/reset-password/:token`.
- **Forgot password:** sign-in links to `/forgot-password`: one email field; the button sends `POST {auth}/forgot-password` with the CSRF header. The answer is always the same "if an account exists for that address, we sent a link" message, for a known and an unknown address alike (auth answers both the same way, and the page does not depend on the address typed). A malformed address, 429 (the server's wait), a switched-off feature (404), 5xx and offline each have their message and keep the form.
- **Reset password:** the mailed link (`{appUrl}/reset-password/:token`) opens a new-password + confirmation form, signed in or not. The two must match before anything is sent; then `POST {auth}/reset-password` `{ token, password }` (token in the body only, CSRF header, `referrerPolicy: 'strict-origin'` so the page address holding the token never reaches the API's logs). Auth's password rules come from the problem's `issues` and show on the field (catalog keys `ui.resetPassword.issue.<code>`, else the server's text). On success auth has signed the account out everywhere: the app replaces the link's URL in the history, asks who is signed in and shows sign-in with "password changed, sign in again". A wrong, used or expired link (`invalid_token`) says so and links to `/forgot-password`. The token is never rendered, logged or put in the title.
- **Password confirmation (step-up):** creating a personal access token and registering a passkey may answer 423 `password_confirmation_required`. Inside `<StrutvaneApp>`, app screens wrap such calls in `useSession().withPasswordConfirmation()`: the app asks for the password (`POST {auth}/user/confirm-password`), keeps asking after a wrong one, and retries the action **once** after it is accepted. Cancel rejects with `PasswordConfirmationCancelledError`.

```tsx
import { useSession } from '@strutvane/ui/react'
import { isPasswordConfirmationCancelled } from '@strutvane/ui'

function NewToken() {
  const { client, withPasswordConfirmation } = useSession()
  const create = async () => {
    try {
      const { plainText } = await withPasswordConfirmation(() => client.createApiToken({ name: 'CI' }))
      // show plainText once
    } catch (error) {
      if (!isPasswordConfirmationCancelled(error)) throw error
    }
  }
  return <button type="button" onClick={() => void create()}>New token</button>
}
```

Outside `<StrutvaneApp>`, `usePasswordConfirmation({ session, messages })` gives the same prompt, and `withPasswordConfirmation(action, confirm)` in `@strutvane/ui/core` is the framework-free retry.

## Designs

```tsx
import { DesignProvider } from '@strutvane/ui/design'
import { plain } from '@strutvane/ui/design/plain'

<DesignProvider design={plain} theme="system" overrides={{ brandHue: 200, radius: '10px' }} nonce={nonce}>
  {/* any Strutvane screens */}
</DesignProvider>
```

A design provides tokens for light and dark, sizes, fonts, the shell (`Shell`, `Sidebar`, `TopBar`, `AuthLayout`, `PageHeader`), sixteen component skins (plus an optional `Tooltip`), a chart palette and four illustrations. Apps brand any design with four public tokens: `--brand-hue`, `--font-sans`, `--radius` and `--density`. To build one, read **[docs/design-contract.md](docs/design-contract.md)**; every design must pass:

```ts
// @vitest-environment jsdom
import { designConformance } from '@strutvane/ui/testing'
designConformance(myDesign, { sources: ['src'], tokenFiles: ['src/tokens.ts'] })
```

It checks every slot, WCAG AA contrast for every token pair in both themes (at every brand hue), no hard-coded colours, that each public token changes the result, no horizontal overflow at 375 px, and axe with 0 violations on nine reference screens.

## What you get

**Detail pages**
- Every field, with belongsTo values linking to the related record (when the viewer may open it).
- **Related records**: each resource whose belongsTo points at this one gets a small list under the record (a customer's orders), filtered by the foreign key, permission-aware like every list. Explicit `hasMany` fields in the manifest work the same way. The foreign-key filter is the list's **scope**: it is always sent, never a removable chip (Clear all keeps it), it can't be replaced by another filter on the same field, and its column (the same value on every row) is left out.
- **Many-to-many links** (hub RFC-0011): a product's tags, on its detail and edit pages, when the manifest describes the relation for this viewer. The linked records are read page by page from the pivot table's API (`GET /api/product-tag?filter[product_id][eq]=1`), titled through the related resource's own API (a record the viewer can't see shows as "hidden record"), added with a searchable picker (`POST /api/product-tag`) and removed after a confirmation (`DELETE /api/product-tag/<id>`). Links save at once, apart from Save. Only the controls the manifest allows are shown, and the server's refusals (already linked, no permission, gone) show as clear messages. Not on the create page: a new record has nothing to link yet.

**Admin screens of add-ons** (hub RFC-0016, framework 0.5)
- An add-on (the inspector, dashboards…) ships no UI code: it registers screens with the framework, and the manifest lists the ones this viewer may open (`screens`, plus plain links in `navigation`). The admin adds each to the sidebar, the palette and the home page, and draws it at its `path`. Unknown paths and screens whose endpoint answers 403/404 look the same ("not found or no access").
- **`table-timeline`** (the inspector): newest-first table, **Load older** (cursor paging, the cursor sent back exactly as received), tabs and filters **in the page URL** (`/inspector?type=query&request_id=…`, only declared filters and options are read or sent), an optional time range, a **details panel** (fields with `showIf`, `code` with Copy, `json` as a collapsible tree), drill-down links built only from validated screen paths, and polling of the first page (≥ 10 s, only while the page is visible, paused after a 429 until `Retry-After`).
- **`widget-grid`** (dashboards): `stat`, `line`, `bar` and `table` cards, each fetched on its own (at most 4 at a time), one **page period control** from the periods every card shares (`?period=30d`), a small control on a card with other periods; minimal SVG charts in the design's chart colours, each with its data as a visually hidden table.
- **`resource-board`** and **`resource-calendar`** (hub RFC-0037, `@strutvane/resource-views`): a Kanban board over an enum column and a month/week calendar over date or timestamp columns, read from the resource's **own** list route (lanes paged on their own, at most 4 at a time; calendar ranges under one `maxEvents` budget). They are the first screens that write, and only one way: a `PATCH` to the resource's own update route (from this actor's descriptor, never from the entry) with **only** the entry's `groupBy`/`position` or `start`/`end` columns, with the CSRF header and an idempotency key. Moves are optimistic and roll back on every refusal (`401` sign in again, `403`/`422` the server's reason, `404` removed, `409`/`412` reload, `429` Try again only after `Retry-After`, `5xx` Try again). Keyboard drag and drop (Space/Enter, arrows, Home/End, Escape), polite live announcements, and "Move to…" / "Reschedule…" for a single pointer. An entry that doesn't match this actor's descriptor shows "not available" and requests nothing. Calendars show the browser's time zone, or the one passed as `timeZone`.
- **List view modes** (`listViews`, RFC-0037 G3): `<StrutvaneApp listViews={{ Deal: ['table', 'resource-views.pipeline'] }}>` lets a resource's list page switch between its table and the boards and calendars over it (`?view=`); a mode this actor can't use is never offered.
- **Safe by default:** every label and value is a text node (never HTML; bidi and control characters are stripped from labels); endpoints must be same-site paths and are resolved only against the manifest's origin, GET only; the `{rowKey}` placeholder is never filled with an empty, `.` or `..` value; a malformed entry is skipped with a warning and never refuses the manifest. Screen data is cached per actor and tenant and cleared on sign-out and workspace switches.

**Navigation**
- A sidebar from the manifest: one entry per resource the viewer may list, plus the manifest's admin screens and links, grouped, ordered (`order`, then A to Z, ungrouped first), with badges; a drawer on phones.
- **Breadcrumbs** and **Back** on every page: Back returns to the list with its page, filters and sort (they live in the URL); on a direct link it goes to the parent page instead of leaving the app.
- **Tab titles** name the page (`Invoices · Acme`, `New invoice · Acme`, `Invoice · Acme`), so tabs, history and screen readers can tell pages apart. A record's own title is never put there: tab titles stay in the browser history and show in the taskbar and in shared screens.
- **Command palette** (Ctrl/Cmd+K or `/`): screens, records (searched on the server, only what the viewer may see) and actions (New post, switch theme, shortcuts).
- **Shortcuts:** `?` help, `g d` home, `n` new, `e` edit, Alt+← back. Single keys never fire while typing or under a dialog.

**Lists**
- Server-side filtering, search, sort and **numbered pages** (25 by default; 10/25/50/100, never above the resource's `maxPerPage`), "Showing 26–50 of 312 posts".
- **Filter chips** for the search and every filter, each removable, plus Clear all. The filter's value box fits the field: Yes/No for booleans, the allowed values for an enum's `is` / `is not`, a date picker for dates and a date-and-time picker (your time zone, sent as an ISO instant) for timestamps. The form starts on the first field that isn't the id.
- The **title cell links to the record**: Ctrl/Cmd+click or a middle click opens it in a new tab, and Tab reaches it.
- A **Columns** menu and **compact rows**, remembered per viewer.
- **Delete** with a confirmation: type the name for a permanent delete; **Undo** after a soft delete.
- New, Edit and Delete appear only when the manifest allows them (the API still enforces every rule).

**Forms**
- Widgets per field type (decimals keep what you typed, with or without thousands grouping: `1,250.50`, or `1.250,50` in German; datetimes in your time zone; JSON as JSON; a searchable, paginated relation picker).
- **What is sent matches the API's types**, decided in one place (`buildPayload` / `toApiValue` in `@strutvane/ui/core`): a relation select's `"12"` goes out as `12`, booleans as `true`/`false`, dates as `YYYY-MM-DD`, datetimes as UTC instants, JSON as parsed JSON, decimals as you typed them. On **create**, empty fields are left out so column defaults apply (never `null` for a NOT NULL column); on **edit**, only changed fields are sent, a cleared nullable field as `null`, and clearing a NOT NULL field says "required" before sending.
- The create form starts from each field's **default** when the manifest carries one (JSON Schema `default` in `field.schema`, e.g. `{ "type": "boolean", "default": true }`).
- Client validation from the manifest; server 422 issues land on the right field (`path`, then `field`, decision #118); every code is lowercase `snake_case`, as the framework sends them (#123).
- The **unsaved-changes guard**: leaving a changed form (a link, Back, Escape, the browser's Back) asks first; reload and close use the browser's prompt.
- One submission at a time; idempotency keys reused while the outcome is unknown.
- A **401 keeps the draft** and opens "Sign in again" over the form.

**Safety**
- Writes send `X-XSRF-TOKEN` from the `XSRF-TOKEN` cookie (decision #17). Reads are retried twice on no answer or a 5xx; writes never are.
- Problems are never shown raw: friendly catalogue messages, a trace reference for 5xx, a clear message for `write_cancelled` (#103). Codes are lowercase `snake_case` (#68, #123); catalogue keys use the lowercase code.
- A crashing cell or widget is contained to itself (error boundaries).
- Sign-out (in the user menu) shows the sign-in screen only after the server confirmed it; so does leaving an impersonation.

**Accessibility (WCAG 2.2 AA is release-blocking):** real tables with captions and `aria-sort`, labelled landmarks, focus management on page changes and in dialogs, polite announcements, and axe in the test suite on every screen.

## Overrides (L1 / L2)

```tsx
<StrutvaneProvider
  api={api}
  manifest={manifest}
  overrides={{
    fieldCells: { 'Invoice.amount': Money },              // one column of one resource
    widgets: { money: MoneyInput },                       // every field of type money
    messages: { required: '{attribute} is mandatory.' },  // any catalogue message or UI text
  }}
/>
```

Widgets resolve `Resource.field` → `field.widget` → field type → `default`; cells resolve `Resource.field` → field type → `default`. A widget renders only its control: put `id` on it and pass `describedBy` to `aria-describedby`.

## Manifest fields the UI reads (RFC-0005, proposed)

Optional on each resource: `maxPerPage` (1–100), `routeKey` (a unique slug/uuid field used in URLs), `ui.order` and `ui.badge` (sidebar), and `relations` (many-to-many relations, hub RFC-0011: entries of `kind: "manyToMany"` with the related resource, its title field and the pivot's path, keys, `maxPerPage` and `capabilities`; other kinds are ignored, a malformed entry is skipped with a warning). Absent or malformed values are ignored, so the UI works with any framework version.

On the manifest itself (hub RFC-0016, framework 0.5): `screensVersion` (1), `screens` (admin screens of add-ons: `table-timeline`, `widget-grid`, `resource-board` and `resource-calendar`, type version 1; other types and versions are skipped with a warning) and `navigation` (plain sidebar links). An unknown `screensVersion` ignores both; any malformed entry is skipped with a warning. The types are declared in `@strutvane/ui/core` (`UiScreen`, `TableTimelineScreen`, `WidgetGridScreen`, `ResourceBoardScreen`, `ResourceCalendarScreen`, `NavigationLink`): they describe what the UI keeps after validating the manifest. See [docs/rfcs/0005-manifest-ui-fields.md](docs/rfcs/0005-manifest-ui-fields.md).

## Development

```bash
npm install
npm run ci      # lint → typecheck → tests + coverage → build
```

Tests use Vitest: core tests in Node, React tests in jsdom with Testing Library, user-event and axe-core; fast-check covers the parsers. Coverage thresholds are 90/90/85/90.

## Works alone, better together

| Package | Role |
|---------|------|
| [`@strutvane/framework`](https://github.com/vishwajit-vm/strutvane-framework) | Backend, database, contracts and CLI |
| [`@strutvane/auth`](https://github.com/vishwajit-vm/strutvane-auth) | Sign-in, tokens, 2FA, teams |
| [`@strutvane/ui`](https://github.com/vishwajit-vm/strutvane-ui) | The admin's behaviour (this package) |
| `@strutvane/design-crisp`, `@strutvane/design-vivid` | The admin's look |
| [`create-strutvane`](https://github.com/vishwajit-vm/create-strutvane) | Project starter |

## Documentation

- [Strutvane docs](https://strutvane-docs.vercel.app/)
- [docs/design-contract.md](docs/design-contract.md): building a design
- [docs/migrating-from-v1.md](docs/migrating-from-v1.md): 0.1 → 0.2
- Blueprint: [18 v2 §5.1 designs](https://github.com/vishwajit-vm/strutvane/blob/main/docs/18-v2-blueprint.md), [19 production readiness](https://github.com/vishwajit-vm/strutvane/blob/main/docs/19-production-readiness.md)

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Public API changes need a changeset, docs and tests.

## Security

Please report vulnerabilities privately. See [SECURITY.md](SECURITY.md).

## Author

Strutvane is created and maintained by **Vishwajit Mall** — [@vishwajitvm](https://github.com/vishwajitvm) · vishwajitmall50@gmail.com

Trademarks: see [TRADEMARKS.md](TRADEMARKS.md).

## License

[MIT](LICENSE) © 2026 Vishwajit Mall
