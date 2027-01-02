# @strutvane/ui

## 0.6.4

### Patch Changes

- 18b3394: Fix (#60): a record's detail page no longer sends one request per relation title, and a title that fails to load no longer shows the raw foreign key as if it were the name.
  
  - **Titles come with the record.** The detail page asks for the record with its belongsTo relations embedded (`GET /encounters/12?include=patient,doctor,department`), so an encounter with four foreign keys costs one request instead of five. The include names follow the framework's rule for a foreign key (`doctor_id` → `doctor`, `from_warehouse_id` → `fromWarehouse`), at most five, only for targets this user may list. A name the server refuses (422 `include_not_allowed`) is dropped and the rest asked again once; any other refusal (422, 400, 403) falls back to the plain request. Either way it is remembered per resource for the session, so a server without includes costs one extra request per resource, never a broken page. Only the built-in HTTP client sends `include`; a custom `ResourceApi` keeps the plain `get`, and its interface is unchanged.
  - **Fewer, gentler lookups for the rest.** Titles that aren't embedded still go through the batched lookup, which now shares one in-flight request per id and sends at most four single-record requests at once (when the target has no `filter[id][in]`), and a failed request fails only its own id.
  - **429 is retried.** A title lookup answered 429 is asked again after the server's `Retry-After` (else 2 s, then 4 s; at least 1 s, at most 30 s per wait), twice at most.
  - **Failures are visible.** The relation cell shows "Loading…" while it asks, "#4361 (name could not load)" when the lookup gave up, and "#4361 (not available)" when the server didn't return the record (deleted, or hidden from this user), instead of the bare id. The texts are new catalog keys `ui.cell.relationLoading`, `ui.cell.relationFailed` and `ui.cell.relationMissing`; each state carries `data-sv-part="relation-state"` and `data-sv-state` for designs.

## 0.6.3

### Patch Changes

- 33c7c76: Accepts @strutvane/framework 0.8: the peer range add `^0.8.0` (now `^0.5.0 || ^0.6.0 || ^0.7.0 || ^0.8.0`), so the package installs next to framework 0.8.0 and the 0.8 CLI loads it. The lower bound is unchanged.

## 0.6.2

### Patch Changes

- 635087d: The app shell mounts once: the manifest finishing loading (or reloading after a workspace switch) now only updates the navigation and the page, so a user menu, workspace switcher or search opened in the first moments stays open (#53).

## 0.6.1

### Patch Changes

- dd86e43: Accepts @strutvane/framework 0.7: the peer range become `^0.5.0 || ^0.6.0 || ^0.7.0`, so the package installs next to framework 0.7.0 and the 0.7 CLI loads it. The lower bound is unchanged.
- 2281560: Admin UX fixes from a newcomer's walk through a fresh app:
  
  - **Related lists keep their scope.** The list under a record (a customer's orders) showed its parent filter as a removable "Customer is 3" chip: removing it, or Clear all, listed every customer's orders under this customer, and a new filter on the same field replaced it. The parent filter is now the list's fixed scope, its one-value column is hidden, and only the viewer's own filters are chips.
  - **The title cell links to the record**, so a record opens in a new tab (Ctrl/Cmd+click, middle click), its link can be copied, and Tab reaches it. A plain click still goes through `onView`. Designs can style it through `data-sv-part="record-link"`.
  - **Tab titles name the page** (`Invoices · Acme`, `New invoice · Acme`, `Invoice · Acme`) instead of the app's name on every page (WCAG 2.4.2). A record's own title is never used: tab titles stay in the browser history and in shared screens.
  - **Filter values fit the field:** Yes/No for booleans, the enum's values for `is` / `is not`, a date picker for dates, and a date-and-time picker for timestamps (sent as the ISO instant the API requires; a typed `2027-01-01` was refused). The form starts on the first field that isn't the id, and switching fields clears the old value.
  - **Numbers with thousands grouping:** `1,250.50` was refused, and in German `1.250` was read as 1.25. A well-formed grouping for the locale (`1,250.50`, `1.250,50`, `12,50,000`, `1 250,5`) is now read as the number; anything ambiguous is still refused, never guessed.
- e044361: Signing in to an account with two-factor authentication on now asks for the code instead of saying "The email or password is wrong" (ui#43). Auth answers the correct password of such an account with 401 `two_factor_required`; the sign-in screen and "sign in again" used to treat every 401 as a wrong password, so people reset working passwords.
  
  The form now moves to a second step: the code from the authenticator app, or a recovery code ("Use a recovery code instead"). It sends `POST {auth}/two-factor-challenge` and then reads the actor from `GET {auth}/me`. A wrong code keeps the step and says so, 429 shows the server's wait, and an expired pending sign-in goes back to the password with a reason.
  
  Additions, all backwards compatible: `SessionClient.twoFactorChallenge` (optional on the interface, always implemented by `createSessionClient`), the `TwoFactorChallengeInput` type, `ui.app.twoFactor.*` catalog messages and the `two-factor-challenge` design hook. A custom `session` without `twoFactorChallenge` shows "this sign-in screen cannot ask for the code" for 2FA accounts instead of the wrong-password message.
- eeb600f: The top bar's bare "Sign out" button is replaced by a **user menu**, the new default: the person's initials and name open a menu that says who is signed in (name, email), their roles across the app and in the current workspace, and, while an admin impersonates them, who did it with **Leave impersonation**; then **Profile**, **Security**, the app's own `userMenuItems`, the theme and **Sign out**. The workspace select becomes a **workspace switcher** that stays usable with many workspaces (search from 8, the current one first, at most 50 shown). New **Profile** (`/user/profile`) and **Security** (`/user/security`) pages use `@strutvane/auth`'s existing routes: password change, two-factor setup with a QR code drawn in the page and recovery codes, passkeys, browser sessions and API tokens, each shown only when auth reports the feature on. `account={false}` turns the two pages off. Every new element carries a `data-sv-part` hook, and neutral fallback rules keep existing designs usable until they style them.
  
  This is a patch, not a minor, on purpose: nothing existing is removed or changed in type (only additions: new props, components and exports), and a 0.7.0 would fall outside the design packages' `^0.6.0` peer range and break their installs.

## 0.6.0

### Minor Changes

- 451dc61: Board and calendar screens (hub RFC-0037, hub#102). `parseManifest` keeps the `resource-board` and
  `resource-calendar` screen types (type version 1) that `@strutvane/resource-views` serves, and the
  admin draws them: a Kanban board over an enum column and a month/week calendar over date or
  timestamp columns, read from the resource's own list route through the new optional
  `ResourceApi.listSearch` (the built-in HTTP client implements it; without it these screens show
  "not available").
  
  They are the first screens that write, and only one way: `sendMove` sends a `PATCH` to the update
  route of the resource's descriptor (never a path from the entry) with only the entry's
  `groupBy`/`position` or `start`/`end` columns, checked on every request, with the CSRF header and
  an idempotency key. Moves are optimistic and roll back for every refusal; a `429` offers Try again
  only after `Retry-After` (`ApiProblemError.retryAfter` is new). An entry that doesn't fit this
  actor's descriptor (`checkResourceView`) shows "not available" and sends nothing.
  
  Accessible drag and drop: Space/Enter lifts and drops, arrows and Home/End move, Escape cancels,
  every step is announced in a polite live region, and "Move to…" / "Reschedule…" work with a single
  pointer. Calendars name their time zone: the browser's, or `timeZone` on `<StrutvaneApp>`.
  
  List view modes (`listViews` on `<StrutvaneApp>`): a resource's list page can switch between its
  table and the boards and calendars over that resource (`?view=`); a mode this actor can't use is
  never offered. New exports: `ResourceBoard`, `ResourceCalendar`, `ListViewSwitcher`,
  `resolveTimeZone`, `checkResourceView`, `sendMove`, `assertMoveBody`, `boardMoveBody`,
  `calendarMoveBody`, `MoveBodyError`, `listViewModes`, `splitListView`, `listViewHref` and their
  types. Designs get new `data-sv-part` hooks (see `docs/design-contract.md`) and a neutral
  zero-specificity layout for them.

### Patch Changes

- 381633d: Accepts `@strutvane/framework` 0.6. The peer range is now `^0.5.0 || ^0.6.0`, so ui installs next to framework 0.6 (the 0.6 core train). No code change: framework 0.5 keeps working as before.

## 0.5.2

### Patch Changes

- 74279a6: Design-contract hooks the Strata design review asked for (designs can't change markup). Every addition is backwards compatible: a design that doesn't style a new hook looks as before.
  
  - **The page follows the theme:** the generated stylesheet sets `color-scheme` and the `bg` token on `:root[data-sv-theme]` (zero specificity, so an app's own `html { background }` wins), and the outermost `<DesignProvider>` keeps `data-sv-theme` on `<html>` in step, so the page scrollbar and overscroll area are dark in dark mode. **Embedded admins:** this sets the page background; pass `documentTheme={false}` (or `designStylesheet(design, { documentTheme: false })`) to leave `<html>` and its background alone.
  - **List columns:** every `th`/`td` carries `data-sv-type` (the field type); numeric columns also `data-sv-align="end"` (new `columnHints()` in `@strutvane/ui/core`).
  - **Enum values** render as the `Badge` skin (tone `neutral`) in lists and records (`EnumCell`); record fields carry `data-sv-type`.
  - **Long cell values:** each list cell's content sits in `<span data-sv-part="cell-value">`, so a design can truncate it; a cut-off value gets its full text as `title` on pointer enter.
  - **Tooltip slot (optional):** `skins.Tooltip` themes tooltips; the plain bubble, with neutral fallback CSS in every generated stylesheet, is used when a design has none. The Back button uses `<WithTooltip>` (keyboard focus and hover with a close grace period, Escape dismisses from anywhere) instead of a native `title`.
  - **Sticky table header:** the list's scroll box carries `data-sv-viewport="table"` and the `<thead>` `data-sv-part="table-head"`; the contract documents the bounded-viewport approach, and the plain design implements it.
  - **Drawer close button:** `ShellProps.closeNav` is a labelled close button ("Close", named "Close menu") for the mobile drawer; it returns focus to the menu button.
  - **Customizable select:** where the browser supports `<selectedcontent>`, every single-choice `Select` gets `<button><selectedcontent></selectedcontent></button>` as its first child (never during server rendering or hydration, so the markup matches).
  - **Fix:** `customPropertiesFor` really skips at-rules (`@media`, `@supports`, `@layer`, nested ones, statement at-rules) and nested rules, and honours CSS escapes and bad strings, so a print-only token no longer leaks into the contrast check.

## 0.5.1

### Patch Changes

- 1f17d1f: Stricter checks for design token and public override values. `isSafeCssValue` (used by
  `defineDesign`, `overrideProblems` and `safeOverrides`) now also refuses values with unbalanced
  `()` or `[]`, an unclosed `'` or `"` quote, `@` (such as `@import`), a comment closer, control
  characters or newlines, and `url(`, `image(`, `image-set(`, `src(`, `cross-fade(`, `element(` or
  `expression(`. A refused override is dropped from the generated stylesheet, as before; a design
  with such a value fails `defineDesign`. The `fontSans` message from `overrideProblems` now names
  the new rules.

## 0.5.0

### Minor Changes

- For `@strutvane/framework` 0.5 (the 0.5 core train).
  
  - The `@strutvane/framework` peer dependency is now `^0.5.0`. A 0.x minor is a new release line, so ui 0.5 goes with framework 0.5, and ui 0.4 stays with framework 0.4. Framework 0.5 is the release that sends many-to-many relations and add-on screens in the manifest.
  
  **Upgrading:** move `@strutvane/framework`, `@strutvane/ui`, your design (`@strutvane/design-crisp` or `@strutvane/design-vivid`) and `@strutvane/auth` to `^0.5.0` together (each as soon as its 0.5 is out), then run `npm install`.
- eb38169: Add-ons can now have admin pages without shipping any UI code: the admin draws them from the manifest (hub RFC-0016). The inspector and dashboards are the first to use this.
  
  When the framework's manifest lists admin screens (the optional `screens` and `navigation` members, sent from framework 0.5), the admin adds each one to the sidebar (under its group), to the command palette and to the home page, and opens it at its own address, such as `/inspector` or `/dashboards/sales`. Two kinds of page are drawn, in the look of your design:
  
  - **Timeline** (`table-timeline`, the inspector): a newest-first table with "Load older", tabs, filters and an optional time range. Filters and tabs live in the page address, so a filtered view can be bookmarked and shared, and Back works. A row opens a details panel beside the table; "Same request"-style links open related entries. When the page asks to refresh, it updates every 10 seconds or more, only while the page is visible, and new entries appear on top.
  - **Dashboard** (`widget-grid`): number, line chart, bar chart and table cards. One period control for the page (the periods all cards share), kept in the address (`?period=30d`); a card with other periods has its own. Cards load on their own (at most 4 at a time), so one slow or forbidden card never blanks the page. Charts are drawn by the admin with your design's chart colours, and every chart also has its data as a table for screen readers.
  
  Safe by default:
  
  - Only what the server lists for you is shown: a page you may not open is "not found or no access", exactly like an unknown address. The server still checks every request.
  - Every label and every value (including recorded requests, SQL and error messages) is shown as text, never as HTML. Invisible direction-changing characters are removed from labels.
  - Pages read only from your own site: an address in the manifest that points elsewhere is refused, and so is a screen with a malformed entry. A broken entry is skipped with a warning; it never breaks the rest of the admin.
  - Only plain entry ids (letters, digits, `.`, `_`, `~`, `-`; never `.` or `..` alone) are ever put into an address.
  - Recorded data can't hide or reorder text: invisible and control characters in values are shown as visible marks, also in what Copy copies.
  - Pages back off when the server is busy: never faster than they refresh, longer each time, and they wait while the page is hidden. A live timeline keeps at most 1,000 entries and tells you when new entries arrived faster than it could show them.
  - Clear messages for every problem: nothing here yet, nothing matches these filters (with "Clear filters"), an entry that no longer exists, too many requests (asked again after the server's wait), temporarily unavailable (with Retry), and the server's own explanation for a refused filter, next to that filter.
  
  When no add-on lists any screens, the admin looks exactly as before.
  
  New exports: `ScreenPage`, `TableTimeline`, `WidgetGrid`, `ScreenValue`, `TrendChart` (`@strutvane/ui/react`), and from the core `parseManifestScreens`, `screensOf`, `navigationOf`, `screenAt`, `createScreenClient`, `fillEndpoint` and the screen types (`UiScreen`, `TableTimelineScreen`, `WidgetGridScreen`, `NavigationLink`). New catalog keys `ui.screen.*`.
- 4d85e2d: A record's many-to-many links can now be seen and changed in the admin, for example a product's tags (hub RFC-0011, acceptance H-02).
  
  When the framework's manifest describes a many-to-many relation (the optional `relations` member, sent from framework 0.5), the record's detail and edit screens show a section for it:
  
  - **The linked records**, by the related resource's title field, read page by page from the pivot table's own API ("Show more", never more than the server's `maxPerPage` per page), with a count when the server gives one. A linked record opens its own page when you may view it. A record you may not see is shown as "hidden record", never dropped.
  - **Add a link**: search the related records, pick one and add it. **Remove a link**: after a confirmation; the related record itself is not deleted. Links save at once, apart from the form's Save button, and the section says so.
  - Only what the manifest allows is shown: no section when you may not list the links, no Add or Remove without the matching permission. The server still decides every request; its refusals show as clear messages (already linked, no permission, the record is gone), and the list then reloads.
  - A resource with no many-to-many relations looks exactly as before. A malformed relation in the manifest is skipped with a warning instead of breaking the admin.
  
  New exports: `RecordLinks` and `ManyToManyLinks` (`@strutvane/ui/react`), `useTargetOptions` and `useRecordLookup` (shared with the relation picker), and from the core `parseManyToManyRelations`, `manyToManyRelationsOf`, `linkSections`, `linkKeyValue`, `linkProblemKey`, `isUnknownOutcome` and the `ManyToManyRelation` types. New catalog keys `ui.links.*`.

## 0.4.0

### Minor Changes

- c57bbab: For `@strutvane/framework` 0.4 (the 0.4 core train).
  
  - The `@strutvane/framework` peer dependency is now `^0.4.0`. A 0.x minor is a new release line, so ui 0.4 goes with framework 0.4, and ui 0.3 stays with framework 0.3.
  - No API changes in ui. With framework 0.4, a pure pivot table (for example `product_tag`) is left out of the manifest, so the admin no longer shows a screen or sidebar entry for it; its API is still served.
  
  **Upgrading:** move `@strutvane/framework`, `@strutvane/ui`, your design (`@strutvane/design-crisp` or `@strutvane/design-vivid`) and `@strutvane/auth` to `^0.4.0` together, run `npm install`, then `node strut migrate`.

## 0.3.1

### Patch Changes

- 74ab79a: Signing in at `/login` now lands on the home page instead of "This page does not exist" (0.3 acceptance G-02), and opening `/login` while signed in goes home, replacing the history entry (an app route at `/login` still wins). The default home page links to every section the person can open (the sidebar's entries), so `/` is a real landing page (F-17). No new public API; designs can style the list through `data-sv-part="home-sections"`.

## 0.3.0

### Minor Changes

- Works with `@strutvane/framework` 0.3 (peer `^0.3.0`). Versions are plain 0.x from now on (0.3.0, 0.3.1, …), no more `-next.N` pre-releases. Design packages must accept `@strutvane/ui` 0.3 in their peer range.

### Patch Changes

- 3978f48: The default API base is `/api`, like Laravel and the framework's routing default (decision of 2026-12-02): `DEFAULT_API_URL` is `/api` (it was `/api/v1`), so an empty `apiUrl` calls the API at `/api`, auth at `/api/auth/*`. The README and examples use `/api`. A versioned base (`apiUrl="/api/v1"`) still works as before; every URL still comes from `apiUrl` (or `authUrl` / `manifestUrl`) and the manifest, never from a literal.

## 0.2.0-next.3

### Minor Changes

- Forms send what the API accepts, and detail pages show related records (acceptance run of 2026-12-01, an app from `npm create strutvane@latest`).
  
  - **Foreign keys are numbers (F-03).** The relation select sent `"customer_id":"12"`, which the API refuses (422), so no record with a belongsTo could be created or edited. Every value now goes through one coercion step, `toApiValue()` (core), for every field kind: integer and foreign-key fields (`schema.type: "integer"`) become numbers (never past 2^53), booleans `true`/`false`, dates `YYYY-MM-DD`, datetimes UTC instants (`Z`), JSON object/array text parsed, decimals kept exact. Values that can't be coerced are passed on unchanged, so validation names them. An edit compares coerced values, so the select's `"12"` for a stored `12` is not a change.
  - **Empty fields are left out on create (F-04).** Empty optional inputs were sent as `null`, which a NOT NULL column with a default refuses (`stock`, `lifetime_cents`, an enum left on "Select…"). `buildPayload()` (core) now omits empty fields on create so the column default applies; a nullable field cleared after a prefilled default is sent as `null`. Edits still send only changed fields; a cleared nullable field is `null`, and clearing a NOT NULL field now says "required" before anything is sent.
  - **Defaults prefill the create form (F-08).** The form starts from each field's JSON Schema `default` (`field.schema.default`) when the manifest carries one; defaults that don't fit the field (an enum value not in the list, a SQL expression) are ignored. Framework 0.2.0-next.4 does not send defaults yet, so until it does, booleans start unchecked and are saved as shown.
  - **Related records on detail pages (F-19).** A record's page lists the records of every resource whose belongsTo points at it (a customer's orders, `filter[customer_id][eq]=12`), derived from the manifest's foreign keys because it has no hasMany fields; explicit `hasMany` fields work as before, without duplicates. belongsTo values link to the related record when the viewer may open it. New `relatedLists()`.
  - New core exports: `toApiValue`, `buildPayload`, `fieldDefault`, `initialFieldValue`, `emptyFieldValue`, `effectiveRequired`, `isBlank`, `isIntegerField`, type `PayloadField`.

## 0.2.0-next.2

### Minor Changes

- 4ae59a1: One API setting, three URLs (demo acceptance UI-1, AUTH-1, UI-2). `<StrutvaneApp apiUrl="/api/v1">` now calls auth at `{apiUrl}/auth/*` and loads the resource manifest from the API's origin (`/.well-known/strutvane.json`, never under the API base), through the new `resolveEndpoints()` (core). New props `authUrl` and `manifestUrl` move one of them without touching the others; `tenancy={false}` stops the `{auth}/tenants` request in apps without teams. A relative `apiUrl` (`api/v1`) is read from the site root, so deep links never prefix the API with the page path. `createSessionClient` takes `authUrl`; `fetchManifest` takes the full `url` (or `baseUrl` as before). Docs use `/api/v1`, the URL contract of hub docs/05.
- 379dc79: Account flows for `@strutvane/auth`'s hardening:
  
  - **Leaving an impersonation signs out.** `<StrutvaneApp>` shows a banner while an admin uses the app as someone else (`GET {auth}/user`; prop `impersonation={false}` turns it off) with **Leave impersonation**. Auth answers `DELETE {auth}/impersonate` with 204 and ends the session, so the app drops every cached record and shows the sign-in screen ("sign in again to continue as yourself"); it never expects to be back as the admin. A leave the server did not confirm keeps the banner and says so; a 401/404 (already gone) still ends with a confirmed sign-out.
  - **Email verification by POST.** The mailed link `/email/verify/:id/:hash?expires&signature` opens a confirm screen; opening it changes nothing, the button sends `POST {auth}/email/verify/:id/:hash?expires&signature` with the CSRF header. Expired, invalid, rate-limited and `set-password` answers each say what to do. New `<VerifyEmail>` and `VERIFY_EMAIL_PATH`.
  - **`password_confirmation_required` (423).** New core `withPasswordConfirmation(action, confirm)`: on 423 it asks once, then retries the action exactly once (a second 423 is returned, never a prompt loop; Cancel rejects with `PasswordConfirmationCancelledError`). React: `<PasswordConfirmDialog>`, `usePasswordConfirmation()`, and `useSession()` inside `<StrutvaneApp>` (`client`, `actor`, `withPasswordConfirmation`). A wrong password keeps the dialog open; 429 shows the wait.
  - **Password reset screens.** Sign-in links to **Forgot your password?** (`/forgot-password`, `<ForgotPassword>`, `FORGOT_PASSWORD_PATH`): `POST {auth}/forgot-password` with the CSRF header, and always the same "if an account exists, we sent a link" answer, whether or not the address has an account. The mailed link `/reset-password/:token` (`<ResetPassword>`, `RESET_PASSWORD_PATH`) works signed in or out: new password + confirmation, auth's password rules from the problem `issues` on the field, then sign-in with "password changed, sign in again" (auth signed the account out everywhere). A wrong or expired link says so and links to a new request; 429, 404 (feature off), 5xx and offline are handled on both screens. The token goes only in the POST body (sent with `referrerPolicy: 'strict-origin'`), never in a URL the app requests, the title or a log. New prop `passwordReset={false}` removes the link and both screens. `<Link>` is now a plain anchor outside a `<Router>`, so `<SignIn>` and the new screens work on their own.
  - Session client: `requestPasswordReset()`, `resetPassword()`, `impersonation()`, `leaveImpersonation()`, `verifyEmail()`, `confirmPassword()`, `createApiToken()`, `passkeyRegistrationOptions()`, `registerPasskey()`. `SignInForm`'s `session` prop now needs only `signIn`.

## 0.2.0-next.1

### Minor Changes

- a9e8751: Speak the `@strutvane/framework` 0.2 error model (hub RFC-0003; CONSISTENCY #123, #69, #128). The peer and dev dependency on `@strutvane/framework` is now `^0.2.0-next.0`.
  
  - **Every error code is lowercase `snake_case`.** Bodiless responses get the framework's codes (`unauthenticated`, `forbidden`, `not_found`, `conflict`, `csrf_token_mismatch`, `validation_failed`, `rate_limited`, `service_unavailable`, `internal_error`), and `NETWORK_ERROR_CODE` is now `'network_error'`. New export `INTERNAL_ERROR_CODE` (`'internal_error'`). If you compare `problem.code` with an old uppercase name, use the lowercase one (the framework's rename table is `LEGACY_ERROR_CODES` in `@strutvane/framework/core`).
  - **Catalogue overrides use the lowercase code**: `ui.problem.code.not_found`, not `ui.problem.code.NOT_FOUND`. An app's own uppercase code, which the framework still accepts until 0.3, also finds a lowercase key.
  - **Every validation issue carries `field`**, the dotted path (`'lines.2.amount'`), as the framework 0.2 requires. Parsed issues still place their message by `path` first and `field` second (decision #118), and `field` is rebuilt from the winning `path`, so the two never disagree. Client-side validation issues and the reference API in `@strutvane/ui/testing` carry it too. New export `pathToField()`.
  - A test scans `src/` and fails on any uppercase error-code literal.

## 0.2.0-next.0

### Minor Changes

- 5e5023d: Add the app shell: `<StrutvaneApp>` (sign-in, workspace switcher, menu, list/create/detail/edit routes for every resource, app routes, 401 handling, default themable styles), plus `ResourceDetail`, `SignIn`, a small router (`Router`, `Link`, `useRouter`, `matchPath`, `RouteDefinition`), `createSessionClient` in the core, and an `onView` action on `ResourceList`.
- 399e81d: **v2 (breaking, the 0.2 line): behaviour only, drawn by a design.** Read `docs/migrating-from-v1.md`.
  
  - **The Design contract** (`@strutvane/ui/design`): `defineDesign()` with typed slots (shell, sixteen skins, four illustrations), light and dark colour tokens, sizes, fonts and a chart palette; the public override tokens `--brand-hue`, `--font-sans`, `--radius` and `--density`; `<DesignProvider>` with a `nonce` for the injected stylesheet, a remembered light/dark/system theme and a CSP-hashed pre-paint theme script.
  - **The plain design** (`@strutvane/ui/design/plain`): the neutral fallback, passing its own conformance suite.
  - **The conformance kit** (`@strutvane/ui/testing`): `designConformance()` checks every slot, WCAG AA contrast for every token pair in both themes and at every brand hue, no hard-coded colours, the override tokens, no overflow at 375 px, and axe on nine reference screens of the real app.
  - **Conveniences:** Back with restored list state, breadcrumbs, the command palette, keyboard shortcuts (never while typing), filter chips with Clear all, column and density preferences, undo delete, type-to-confirm for permanent deletes, the unsaved-changes guard, sign in again on a 401 that keeps the draft, toasts.
  - **Lists:** numbered pages, 25 rows by default (10/25/50/100), never above the resource's `maxPerPage`; `page[number]` in URLs.
  - **Safety:** `X-XSRF-TOKEN` on every write; reads retried on no answer or a 5xx, writes never; 422 issues read `path`, then `field`; a clear `write_cancelled` message; problem codes matched in any case.
  - **Manifest:** reads `maxPerPage`, `routeKey` (`/posts/hello-world` URLs), `ui.order` and `ui.badge` when present (RFC-0005, proposed).
  - **Packaging:** `@strutvane/framework` is now a required peer (`@strutvane/framework/contracts` replaces `@strutvane/contracts`); Node `>=24.3`; built and published with npm.
  - **Removed:** `APP_STYLES` and the `styles` prop; `confirmDelete` (use `deletable`); the cursor list API (`nextPage`, `previousPage`, `hasPrevious`, `ListPageState`).

### Patch Changes

- 873cea6: Default app styles declare `color-scheme: light dark`, so in dark mode the browser draws native controls (select option lists, the date and datetime pickers, scrollbars) dark too, instead of light popups and dark-on-dark picker icons inside the dark theme.
- 3a1d3e4: Sign-out only shows the sign-in screen once the server confirmed it (or answered 401 because the session was already gone). A failed sign-out (offline, 5xx) now keeps the user signed in with the message "Could not sign out. You are still signed in; please try again." instead of hiding a still-valid session behind the sign-in screen. New catalog key: `ui.app.signOutFailed`.
- 9b093eb: A cell or widget that throws while rendering (an app override, an unknown field type, a value of an unexpected shape) no longer blanks the whole screen. Each list cell and detail field shows "Cannot display this value", and each form field shows "This field cannot be displayed. The other fields can still be saved."; everything else keeps working, and a cell retries when its value changes. New export: `RenderBoundary`; new catalog keys `ui.cell.error` and `ui.form.widgetError`.
- 8b92de4: Datetime fields (`type: "datetime"` / `"timestamp"`) get a widget and a cell. They fell back to a plain text input showing the raw UTC text (`2026-11-14T08:30:00.000Z`), and a time typed without an offset was refused by the API; cells showed the raw ISO text. `DateTimeWidget` is a native `datetime-local` input in the viewer's time zone that sends an ISO-8601 instant in UTC; `DateTimeCell` formats the instant in the viewer's time zone and keeps the exact value in `<time dateTime>`. New exports: `DateTimeWidget`, `DateTimeCell`, `toLocalInput`, `fromLocalInput`.
- da53cf6: `DecimalCell` (decimal and money values) shows at least two fraction digits and never fewer than the value has. A `decimal(12,4)` value such as `"1.2345"` was displayed as `1.23`, hiding the stored value and making different values look identical.
- e25f8e2: `<ResourceDetail>` deletes once per user action. A second click while the confirmation or the request was pending sent another `DELETE` (and showed "no longer exists" for a record that was just deleted), and every attempt used a new idempotency key. The Delete button is now disabled while a delete is pending, and the key is reused until the delete succeeds, like the list's Delete.
- 51aa428: Filter values now follow the server's rules exactly, so a filter the UI accepts is the filter the server applies. Decimal, money and big-integer values stay exact text (`9007199254740993` was sent as `9007199254740992`, `12345678901234567.89` was rounded, `1e21` was sent as `1e+21` and refused); datetime values must be ISO-8601 with an offset (zone-less text such as `Nov 14 2026` was sent and refused); text values are limited to 200 UTF-16 code units, as the server counts them. Applies to the filter bar and to filters read from the URL.
- eac0002: List URLs: a `search` value the server refuses (over 200 UTF-16 code units, or containing NUL) is now dropped and reported like any other bad parameter instead of being sent and failing the whole list with a 422, and the search box is limited to 200 characters. A page opened by link (a `page[cursor]` in the URL, no history) can now go back to page 1 with "Previous page" instead of being stuck.
- 03d3f3e: JSON fields (`type: "json"`) get a JSON widget and cell. They were edited in a plain text input, so saving sent the typed text as a JSON string, which the API accepts, silently replacing an object with a string; the detail page showed an empty dash. The new `JsonWidget` parses the text and sends the JSON value, refuses text that does not parse ("Value must be valid JSON.", catalog key `invalid_json`) and keeps the draft while typing; `JsonCell` shows the JSON. New exports: `JsonWidget`, `JsonCell`, and `InvalidJsonText` from `@strutvane/ui/core`.
- 4364fe9: `<ResourceList>` (and `useListQuery`) follow URL changes made outside the list. The URL was read only at mount, so clicking the menu entry of the list you were on, or Back/Forward between two states of the same list, changed the address bar while the list kept its old filters, sort and search. A new `initialSearch` that differs from the state the list reported now resets the list (search box included); the URL the list reported itself changes nothing. `useListQuery` returns a new `generation` counter that increases on each such reset.
- 19fae94: Relation collections (`hasMany`, `hasOne`, `manyToMany`), which the framework's manifest lists as fields but which have no value on the record, are no longer shown as an always-empty list column or as an empty read-only input in edit forms. The detail page keeps rendering them as related lists. An explicit `ui.listColumns` entry is still honoured.
- 291cfba: Accessibility: `<StrutvaneApp>` moves focus to the main area when the page changes (menu link, Open, Edit, Save, Back/Forward), so keyboard and screen-reader users land on the new content instead of on a link or button that may no longer exist. The first load and list query changes (filters, sort, paging) do not move focus.
- ce93dd3: App-shell routing fixes. Record ids are decoded from the URL once, so an id with spaces, slashes or non-ASCII characters reaches the API encoded once instead of twice (`a%2520b`, a 404); a malformed encoding shows "not found". Resource paths from the manifest are stored without surrounding slashes, so a path such as `/partners` can no longer turn a menu link into a protocol-relative link to another site (`//partners`), and multi-segment paths (`admin/accounts`) are routed instead of showing "not found".
- a98d518: `<ResourceForm>` sends one submission at a time. A second submit while the first request was in flight (Enter pressed twice, a fast double click, a script) used to send another create or update; since the API does not deduplicate the `Idempotency-Key`, a double create made two records. Further submits are ignored until the first one settles; after an error the form can be submitted again.
- efaf12e: Decimal and big-integer values exchanged as strings (`"1250.50"`, schema `type: "string"`) are shown by the number cells instead of an empty dash, and the number widget sends them back as exact text instead of a JavaScript number the API refuses. The default app styles use zero-specificity `:where()` selectors, so app CSS overrides them without workarounds.
- 920c811: Default app styles: a wide table now scrolls sideways inside the main area at every screen width. The rule existed only below 720px, so on desktop a table with many or long columns pushed the whole page, header and menu included, sideways.
- b69f0b1: A workspace switch the server refuses or that fails (403, offline, 5xx) now shows "Could not switch the workspace. Please try again." in the header instead of failing silently with an unhandled promise rejection, and the automatic selection of a user's only workspace is attempted once per workspace. New catalog key: `ui.app.switchFailed`.

## 0.1.0-next.0

### Minor Changes

- First implementation of the renderer core (Phase 1, ADR-0014):
  
  - `@strutvane/ui/core` (framework-free): manifest client with defensive validation, the ADR-0011 list-query URL format (repeated keys) and its `POST /query` fallback, the one filter builder, the list-state reducer with a cursor stack, client validation from the manifest, issue routing (deepest field → parent → banner), problem handling that never crashes on malformed responses, a small safe ICU-style message formatter, typed widget/cell registries, a batched record loader for relation labels, and a `fetch` client with idempotency keys.
  - `@strutvane/ui/react`: `<StrutvaneProvider>`, `<ResourceList>` (TanStack Table v9, server-side sort/filter/search/cursor pagination, URL deep links, virtualization above 100 rows with a fail-safe window, capability-gated New/Edit/Delete), `<ResourceForm>` (TanStack Form, widgets per field type, a searchable paginated belongsTo picker, client + server validation incl. array paths, focus management, idempotent retries), `<FieldShell>`, `<FilterBar>` and L1/L2 overrides through the provider.
