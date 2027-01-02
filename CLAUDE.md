# CLAUDE.md: Strutvane UI (`@strutvane/ui`)

Project memory for Claude Code in this repository. Keep this file short, accurate and current.

## Ecosystem memory (shared by every Strutvane repo)

The file below is synced from strutvane-tooling and is identical in every repo. It covers how the whole ecosystem fits together: repo map, decisions, connection rules, standards, workflow and current status. Read it before changing anything.

@.claude/ECOSYSTEM.md

## What this repo is

The **behaviour** of the Strutvane admin: auto CRUD screens from the resource manifest, the sidebar,
the command palette, shortcuts and every UX convenience. It has **no look of its own**: everything
renders through a design (`defineDesign()`, blueprint §5.1). It also defines the Design contract and
the conformance kit that Crisp, Vivid and community designs implement.

## Status

- **v2 is on npm; plain 0.x versions since 0.3.0 (decision #137): changesets left pre mode, never `changeset pre enter` again.**
- Gates: hub `docs/19-production-readiness.md` (R1–R9); evidence in `RELEASE-READINESS.md`.
- `@strutvane/framework` `^0.5.0 || ^0.6.0 || ^0.7.0 || ^0.8.0` is a required peer (contracts at
  `@strutvane/framework/contracts`); the dev dependency is the published `0.5.0`. To try an
  unpublished framework, `npm install --no-save --ignore-scripts <tarball>` (never commit it).
- Error model = framework 0.2 (hub RFC-0003): codes are lowercase `snake_case` (#123,
  `test/error-codes.test.ts` fails on an uppercase code literal in `src/`); every issue carries
  `field`, placed by `path` first (#118).
- Manifest fields `maxPerPage`, `routeKey`, `ui.order`, `ui.badge`: read when present, ignored
  otherwise (`docs/rfcs/0005-manifest-ui-fields.md`, proposed).

## Commands

```bash
npm install
npm run ci                                   # biome → tsc → vitest --coverage → tsdown
npx vitest run test/conveniences.test.tsx    # one file while iterating
node .github/scripts/check-code-rules.mjs && node .github/scripts/check-package.mjs
node ../tooling/scripts/sync.mjs --repo ui   # re-sync shared configs from tooling
```

## Structure

- `src/core/`: framework-free (no React). Manifest client (+ `resource-extensions.ts` for the v2
  fields), list-query URL format, the ONE filter builder, list state (numbered pages), validation,
  issue routing, problems, messages, registry, record batcher, HTTP and session clients (`xsrf.ts`),
  the sidebar model (`navigation.ts`), the shortcut rule (`shortcuts.ts`), list preferences.
- `src/design/`: the contract: `tokens.ts`, `slots.ts`, `define-design.ts`, `stylesheet.ts`,
  `color.ts`, `DesignProvider.tsx`; `plain/` is the fallback design (colour literals only in
  `plain/tokens.ts`).
- `src/react/`: behaviour components, rendering only through `useSkins()` / `useShellSlots()`.
- `src/testing/`: `designConformance()`, the pure checks, the reference API and screens.
- `docs/`: `design-contract.md` (for design authors), `migrating-from-v1.md`, `rfcs/`.

## Invariants (tests guard these)

- **No look here:** no colour literal outside `src/design/plain/tokens.ts` (the conformance kit
  scans `src/design/plain`); behaviour markup carries `data-sv-part` hooks, never classes with style.
- **Server-side list operations:** `manualSorting`, `sortDescFirst: false` (first click ascending).
- **One filter builder:** unknown fields, operators and parameters are dropped and reported.
- **Page sizes** never exceed the resource's `maxPerPage` (lists, pickers, the batcher, the palette).
- **Writes** carry `X-XSRF-TOKEN` and an idempotency key; only reads are retried.
- **Relation titles** (issue #60; `src/core/record-includes.ts`, `include-reader.ts`,
  `record-batcher.ts`, `src/react/relations.ts`; tests `test/detail-titles.test.tsx`,
  `test/core/record-includes.test.ts`, `test/core/record-batcher.test.ts`): a detail record asks for
  its belongsTo titles with `?include=` (names by the framework's rule `doctor_id` → `doctor`, at
  most 5, only listable targets, only through the built-in HTTP client; `ResourceApi` is unchanged).
  A refusal (422/400/403) falls back to a plain GET and is remembered per API and resource. Other
  titles go through the batcher (one in-flight request per id, at most 4 single GETs at once). A
  429 is retried twice after `Retry-After` (1–30 s); a title cell never shows the bare id as the
  title: "Loading…", "#id (name could not load)" or "#id (not available)" from the catalog.
- **Shortcuts** obey `shortcutBlocked`: never while typing or under a modal.
- **Dialogs** trap focus and return it; Cancel / Keep editing get focus in confirmations.
- **A 401** opens "sign in again" over the page; a different person clears every cached record.
- **Landmark names are unique** on every screen (axe `landmark-unique`).
- **Number widget** keeps the draft text; datetimes in the viewer's time zone; one form submission
  at a time; render errors contained per cell/widget; sign-out only after the server confirms.
- **Account flows** (`@strutvane/auth` hardening-2, `test/account-flows.test.tsx`): leaving an
  impersonation SIGNS OUT (204; clear every cache, show sign-in, never expect the admin back); the
  verification link's screen POSTs only on the button (never on load); a 423
  `password_confirmation_required` asks once and retries the action exactly once.
- **User menu and account pages** (`src/react/UserMenu.tsx`, `WorkspaceSwitcher.tsx`, `account/`,
  `src/core/account-*.ts`, `qr.ts`; tests `test/user-menu.test.tsx`, `test/account-pages.test.tsx`,
  `test/core/account-*.test.ts`, `test/core/qr.test.ts`): with auth on, the top bar has the user menu
  (never a bare Sign out button) and, with teams, the workspace switcher (searchable from 8, at most
  50 shown, current first). Account feature flags are deny by default (only a literal `true`); a
  404 hides a section; while impersonating, Security shows a notice and requests nothing. App menu
  items: in-app paths only, `permission` needs `can()`. The QR code is drawn locally (the secret
  never leaves the page); `test/fixtures/qr-vectors.json` holds hashes from an independent encoder.
  The switcher lists only what `GET {auth}/tenants` returns: no cross-tenant path is invented here.
- **Password reset** (`test/password-reset.test.tsx`): the forgot-password answer is the SAME page
  for every address (never branch on the response body or the address); the reset token goes only
  in the POST body (never a URL, the title, a log), sent with `referrerPolicy: 'strict-origin'`;
  after a reset, re-ask `/me` and replace the link's URL in the history.
- **Admin screens** (hub RFC-0016; `src/core/screens.ts`, `screen-*.ts`, `src/react/TableTimeline.tsx`,
  `WidgetGrid.tsx`; tests `test/core/screen*.test.ts`, `test/screens-*.test.tsx`): the manifest's
  `screens`/`navigation` are parsed deny-by-default (a bad entry is dropped with a warning, never a
  refused manifest); endpoints are same-site paths resolved ONLY against the manifest's origin,
  GET only; `{rowKey}` is never filled with an empty, `.` or `..` value (L8); only declared params
  are sent; every label and value is a text node (no `dangerouslySetInnerHTML`); polling ≥ 10 s
  (timeline) / ≥ 30 s (grid), only while visible, paused after 429/503 until `Retry-After`; at
  most 4 widget requests at once; a 403/404 looks like an unknown path. The screen types are
  declared in ui until the framework peer moves to 0.5.
- **Board and calendar screens** (hub RFC-0037 §4.6; `src/core/resource-views/`, `ResourceBoard.tsx`,
  `ResourceCalendar.tsx`, `list-views.ts`; tests `test/core/resource-views*.test.ts`,
  `test/screens-board.test.tsx`, `test/screens-calendar.test.tsx`, `test/list-views.test.tsx`): the
  only screens that write. `sendMove` is the one write path: `PATCH` to the descriptor's `path`
  (never the entry's), body copied once and checked by `assertMoveBody` (only `groupBy`/`position`
  or `start`/`end`, scalar values), through `ResourceApi.update` (XSRF + idempotency key). The
  entry is checked against this actor's descriptor first (`checkResourceView`): any mismatch is
  "not available" with no request. Updates of one drop go one by one and stop at the first failure
  (no compensating writes); one move per card in flight. `src/core/resource-views/{positions,
  query,keyboard,state,calendar}.ts` are ports of `@strutvane/resource-views/client`, checked by its
  vendored vectors (`test/fixtures/resource-views-client-vectors.json`; copy it again when the
  add-on changes them). ui never imports that add-on.
- **Design hooks from the Strata review** (`test/strata-followups.test.tsx`,
  `test/design/custom-properties.test.ts`): `<html data-sv-theme>` follows the theme (outermost
  provider only, restored on unmount; `documentTheme={false}` opts out and drops the `:root` rule);
  optional-skin fallbacks get neutral `:where()` CSS in every generated stylesheet (`fallback-styles.ts`); list `th`/`td` carry `data-sv-type` (+ `data-sv-align="end"`
  on numbers); enum cells are `Badge`s; cell content sits in `cell-value`; optional skins
  (`Tooltip`) are filled from plain by `useSkins()`; `Select` gets `<button><selectedcontent>` only where
  supported; `customPropertiesFor` never reads inside an at-rule or a nested rule.

## Boundaries (non-negotiable)

- Dependencies: `@strutvane/framework` (contracts only, at runtime) as a peer. It talks to the
  framework and `@strutvane/auth` over HTTP (manifest, REST, session endpoints), never imports them.
- Designs depend on this package; this package never imports a design except `plain`.
- Public API changes need a changeset, docs and tests. Contract changes need an RFC.

## Conventions

- TypeScript strict, ESM only, Node 24+ (Node 26 LTS is the target). No decorators or reflection.
- Validation uses Standard Schema with Zod 4 as the default. Errors are RFC 9457 problem+json.
- Tooling: npm, tsdown (build), Biome (lint/format), Vitest (tests), Playwright (UI e2e), Testcontainers (DB).
- Code generation and AST work pin the TypeScript 6 compiler API (`@typescript/typescript6`), because TypeScript 7 has no compiler API.
- Releases: Changesets, npm trusted publishing (OIDC) with provenance. Core packages share a major release train.
- **Docker is local-only and never committed** (ADR-0006). Never commit `.env`; keep `.env.example` complete and documented.
- Windows, macOS and Linux are all first-class. Use no bash-only scripts.

## Definition of done (for any change)

Code, tests, docs and a changeset ship together. Security implications are noted. The CLI help or reference is updated if commands changed.

## Where things are

- `.claude/skills/`: task playbooks for this package (invoke by name)
- `.claude/agents/`: specialised reviewer subagents
- `.claude/commands/`: slash commands (`/spec`, `/pre-pr`)
