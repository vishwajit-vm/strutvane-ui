# feat/strata-followups: Design-contract hooks from the Strata review (2026-12-27)

Worktree `packages/_work/ui-strata-followups`, branch `feat/strata-followups` from `main` 5fa6184 (ui 0.5.1).
The nine items of the Strata review (22 Dec, `_work/strata-polish/NEXT.md` "Needs `@strutvane/ui`") that a
design can't fix because it can't change markup. Every hook is documented in `docs/design-contract.md`
(§6 slots, §7 hooks, "The document follows the theme", "Sticky table header", "How the contract grows").
Patch changeset `strata-followups.md`; not versioned (the coordinator runs `changeset version`).

## Done
1. Document theme: generated `:where(:root[data-sv-theme])` rule (color-scheme + bg); `<DesignProvider>` keeps
   `data-sv-theme` on `<html>` in step, restores on unmount; `documentTheme={false}` opts out.
2. `data-sv-type` on list `th`/`td` (+ record fields), `data-sv-align="end"` on `NUMERIC_TYPES` (`src/core/column-hints.ts`).
3. `EnumCell` (Badge, tone neutral) for `enum` in lists and records.
4. `CellValue` span (`data-sv-part="cell-value"`), `title` only when cut off (on pointer enter).
5. Optional `Tooltip` skin (`TooltipProps`), filled from plain by `active-skins.ts`; `WithTooltip`; Back button uses it.
6. Sticky header: `data-sv-viewport="table"` on the list region, `table-head` on `<thead>`; bounded-viewport approach
   documented and implemented in plain (from 48 rem).
7. `ShellProps.closeNav`: labelled drawer close button, focus back to the menu button.
8. `customPropertiesFor`: a scanner that skips every at-rule and nested rule (strings/comments honoured);
   `test/design/custom-properties.test.ts` covers the class + a fast-check property.
9. `selected-content.ts`: `<button><selectedcontent>` first child of single-choice selects where supported.

## Review fixes (ui#21 independent review, 9 items, each with a test)
1. Fallback Tooltip styled under every design: `src/design/fallback-styles.ts`, written by `designStylesheet()` under `:where()`;
   plain's own copy removed. 2. Scanner: backslash + next char literal everywhere, a newline ends a bad string (examples +
   property). 3. Tooltip: Escape via a document capture listener while open; 100 ms close grace. 4. Only the outermost
   `<DesignProvider>` owns `<html>` (and writes the `:root` rule). 5. Select wrapper cached per `Select` component.
   6. `<selectedcontent>` via `useSyncExternalStore` (server/hydration snapshot `false`). 7. `documentTheme: false`
   drops the `:root` rule (`StylesheetOptions.documentTheme`), changeset says so. 8. Contract: the virtualizer scrolls the
   box only when the design bounds it. 9. Drawer close: the word "Close" instead of a "×" glyph.

## Results (2026-12-27, agent-reported)
- ui gate at 427ca89: 3x green in a row, 1,107 passed each, coverage 97.14 / 92.9 / 97.2 / 98.48. (One earlier
  run died on "Timeout waiting for worker to respond", vitest workers not starting under machine load, with 0 test
  failures; the count was restarted.)
- Design gates with this `dist` swapped into `node_modules/@strutvane/ui`: Crisp `origin/main` 110/110, Vivid
  `origin/main` 237/237 (temporary detached worktrees, removed afterwards), Strata (`_work/strata-polish`, branch
  `strata-polish`) 250/250 with lint on its 72 tracked files (an untracked `test/zz-preview.test.tsx` there fails
  the formatter and is not ours). Strata's `node_modules` restored with `npm ci`.
- After the review fixes (5c7417a): ui gate 3x green in a row, 1,115 passed each, coverage 97.18 / 92.91 / 97.23 /
  98.53. Design re-checks with that `dist`: Crisp `origin/main` 110/110, Vivid `origin/main` 237/237, Strata at
  `strata-polish` ebb886d 273/273 with lint (no `--write`) clean on its 74 tracked files. Every design check ran in
  a temporary detached worktree, removed afterwards; no design files were touched.

## How to verify
```bash
npm ci && npm run ci        # 3x
npx vitest run test/strata-followups.test.tsx test/design/custom-properties.test.ts test/core/column-hints.test.ts
```

## Next
- Coordinator: verify (gate 3x), merge, `changeset version` → 0.5.2 with the designs' peer range unchanged.
- Designs (Crisp, Vivid, Strata): style the new hooks (numbers, enum badges, cell-value truncation, Tooltip,
  sticky header viewport, drawer-close, select-button).
- Later, separately: move the other native `title`s (screen values) to `WithTooltip` where a control is focusable;
  render `set` fields as badges too (today they fall back to the empty marker).

---

# fix/override-balance: stricter design-value sanitiser (2026-12-23)

Worktree `packages/_work/ui-override`, branch `fix/override-balance` from `main` 1214046. `isSafeCssValue`
(behind `defineDesign`, `overrideProblems`, `safeOverrides`) also refuses unbalanced `()`/`[]`, unclosed quotes,
`@`, comment closers, control characters and resource/script functions (`url(`, `image-set(`, `expression(`, ...).
Tests: `test/design/override-sanitiser.test.ts` (refused classes, the `Inter (` regression, two fast-check properties
checked with an independent CSS tokenizer). Patch changeset added; not versioned (the coordinator runs
`changeset version`). PR open, not merged (`RELEASE_ENABLED` is on).

Verify: `npm ci && npm run ci` 3x; `npx vitest run test/design`.

---

# feat/admin-screens: admin screens from the manifest (hub RFC-0016 step 2, accepted, decision #148)

Worktree `packages/_work/ui-screens`, branch `feat/admin-screens`, built on `feat/belongs-to-many-links`
(4d85e2d, RFC-0011). Release-prepared on 2026-12-13 as **0.5.0** for the framework 0.5.0 train (PR to `main`,
not merged): peer `^0.5.0`, dev `0.5.0`, lockfile from the registry.

## How to verify
```bash
npm ci && npm.cmd run ci                      # 3x in a row
npx vitest run test/core/screens.test.ts test/core/screen-data.test.ts test/core/screen-client.test.ts
npx vitest run test/screens-timeline.test.tsx test/screens-grid.test.tsx test/screens-polling.test.tsx
```

## Next
- Coordinator: verify the 0.5.0 PR (gate 3x), merge, and the lead approves the staged release.
- Later (separate change): replace the ui-declared pivot and screen types with the framework 0.5 contract types.
- End-to-end against framework `release/0.5.0` + inspector/dashboards with screens (RFC §9 steps 3–4), in a real
  browser under the page CSP (deviation 7/9 below).
- Design packages: styles for the new hooks (deviation 8).

## 2026-12-13 (account A, agent session): release 0.5.0
- Merged `origin/main` (already contained). Peer `^0.5.0`, dev `0.5.0`, `npm install` from the registry (0 `file:`
  entries); `test/packaging.test.ts` pins `^0.5.0`; CLAUDE.md and the two type-module comments updated. Changeset
  `framework-0-5.md` (minor); the other two changesets reworded (no "0.4" fallback, since 0.4 can't be installed now).
- Gate: run 2 of the first 3x failed 2 tests (`Unable to find role="option"`) while the machine sat at 100% CPU:
  `waitFor`'s 1 s default budget. Whole-class fix: `test/setup-async-timeout.ts` (setupFiles) sets
  `asyncUtilTimeout` to 5 s, proven by `test/setup-async-timeout.test.ts`. Then 3x green: 989 passed each.
- `changeset version` → 0.5.0; lockfile root lines 3/9 bumped; CHANGELOG puts the framework line first.

## 2026-12-13 (account A, agent session)
- **Contract types declared in ui** (`src/core/screens.ts`), mirroring framework `release/0.5.0`
  `src/contracts/manifest.ts` (served shape, plain-text labels): `UiScreen` = `TableTimelineScreen | WidgetGridScreen`,
  `ScreenNav`, `ScreenColumn`, `ScreenField`, `ScreenFilter`, `ScreenTab`, `ScreenLink`, `NavigationLink`, `UiManifest`.
- **Parser** `parseManifestScreens` (called by `parseManifest`): deny by default; absent → nothing; unknown
  `screensVersion` → both members ignored (1 warning); malformed entry / unknown type or `typeVersion` / repeated id
  or path (case-insensitive) → dropped with a warning; never refuses the manifest. Same patterns and caps as the
  framework (ids, params, data keys without `__proto__`/`constructor`/`prototype`, icons, periods, page size ≤ 100,
  refresh ≥ 10 s / ≥ 30 s, unique params / tab ids / options, tab presets declared). Same-site paths
  (`isSameSitePath`). Labels: `\p{Cc}\p{Cf}` stripped, whitespace collapsed, capped 80/200/40/80. Unknown members of
  known types ignored (forward-compatible). Second pass: links to screens not kept (or to grids) dropped; undeclared
  link filters dropped. Navigation links validated; repeats and links on a screen's path dropped. Max 200 entries.
- **Wiring** (`navigation.ts`, `StrutvaneApp.tsx`): `sidebarEntries` adds `screenSidebarEntries` (screens with `nav`
  as `screen:<id>`, links as `nav:<name>`, no `can()`); palette adds `screenPaletteEntries` (screens without nav);
  routes: app routes → built-ins (sign-in, reset, verify) → screens (`screenAt`, exact path) → resources. Screen data
  keyed `['strutvane','screen', actorId, tenantId, screenId, …]` (cleared with the cache on sign-out/switch).
- **Client** (`src/core/screen-client.ts`): `createScreenClient({ manifestUrl })`: GET only, resolved only against
  the manifest's origin; endpoint re-checked (`isSameSitePath`, or a filled path of unreserved chars + `%XX`), the
  resolved URL must keep origin and exact pathname; param names checked; read retries on network / 5xx except 503;
  `ScreenProblemError` keeps `Retry-After` (capped 1 h) and marks UI-made problems `local` (never retried).
  Readers: `readTimelinePage` (ListResult; rows without a usable key dropped and counted), `readDetailRow`,
  `readGridLayout` (`display`, else derived from dashboards' `kind`; bad widgets dropped; max 50), `readWidgetValue`
  (kind must fit display), `sharedPeriods`, `createLimiter`.
- **L8** (`fillEndpoint`, `rowKeyText` in `screen-data.ts`): a placeholder value must be a string or finite number,
  not empty, `.`, `..`, ≤ 200 chars, encodable (lone surrogate refused); encoded as ONE segment with
  `encodeURIComponent` plus `!'()*` escaped. Fuzz test: a filled path always parses back to itself on the same origin.
- **`table-timeline`** (`src/react/TableTimeline.tsx`): table with declared columns, Details button and row links;
  "Load older" (cursor as sent; chain starts at the first load's cursor, polls never move it); tabs as links (active
  tab derived from the filters, no extra param); filter form (enum applies at once, text on Apply, `maxLength`);
  optional time range (`_range` in the URL, sends `fromParam`/`toParam` as ISO instants); detail panel (`<aside>`,
  focus moves in, Escape/Close returns focus; fields with `showIf`; detail links); polling of the first page only
  (≥ 10 s, paused while hidden, stopped after 429/503 until `Retry-After`), new rows merged on top and announced.
  States: skeleton, `ui.screen.empty`, `ui.screen.emptyFiltered` + Clear filters, 401 → sign-in-again (query cache),
  403/404 → the app's not-found page (byte-identical to an unknown path), 404 detail → `ui.screen.rowGone`,
  400/422 → issues next to the filter (`path[0]`/`field`), else banner; 429/503/5xx/offline via `problemBannerText`
  (5xx `detail` never shown) with Retry for 5xx/503/offline.
- **`widget-grid`** (`src/react/WidgetGrid.tsx`, `charts.tsx`): layout → cards (`Card` slot, `data-sv-span`, inline
  `gridColumn` via the style object); ≤ 4 widget requests at once; page period control from `sharedPeriods`
  (`?period=`), own control on a widget with other periods or when nothing is shared; stat (value, change with arrow
  AND words), line (polyline per run; nulls break the line), bar (rects from zero), table (`and more`); hidden data
  table per chart; 404 → card removed + layout re-read once; 422 `period_not_allowed` → default period; shape
  mismatch → `ui.screen.widgetError`; 4xx text / 5xx catalog per card; layout 403/404 → not found; no widgets →
  `ui.screen.noWidgets`; all-null trend / empty table → `ui.screen.noData`; refresh ≥ 30 s while visible.
- **Values** (`screen-values.tsx`, `screen-format.ts`): all text nodes; `code` `<pre>` + Copy (clipboard text);
  `json` collapsible `<details>` tree (6 levels / 200 keys, "Show more"); `badge` tone by class; `datetime` local +
  UTC title; numbers/durations in the locale; em dash for null.
- **Catalog**: `ui.screen.*` (48 keys) in `src/core/messages.ts`.
- **Plain design**: minimal styles for the new hooks (`src/design/plain/styles.ts`); hooks documented in
  `docs/design-contract.md` §7. README "Admin screens of add-ons" + manifest fields; CLAUDE.md invariant; changeset
  `.changeset/admin-screens.md` (minor).
- **Tests**: `test/core/screens.test.ts` (parser table, ~65 malformed cases, attack strings, 3 fast-check properties,
  1000/500/1000 runs), `test/core/screen-data.test.ts` (L8 table + 2000-run fuzz, filters/tabs/params/links fuzz),
  `test/core/screen-client.test.ts` (origin, refusals, 500-run fuzz, retries, Retry-After, readers, limiter),
  `test/core/screen-format.test.ts`, `test/screen-values.test.tsx`, `test/screens-timeline.test.tsx` (wiring,
  paging, tabs/filters in URL, detail, links, L8, all error states, 403/404 parity, injection, tenant switch, time
  range, axe), `test/screens-polling.test.tsx` (fake timers: 10 s, hidden, 429, grid 60 s),
  `test/screens-grid.test.tsx` (cards, period control, concurrency ≤ 4, 404/422/shape/5xx per card, empty states,
  injection, axe), `test/types.test-d.ts` (narrowing, readonly, GET-only client).

- **Independent security review** (security-reviewer agent on 21f0535..eb38169): no critical/high. All its
  medium and low items are fixed with tests in the next commit:
  - back-off after 429/503 has a floor (10 s timeline / 30 s grid, whatever `Retry-After` says, including `0` and
    past dates), doubles per back-off in a row (max 5 min), stops after 5 (Retry button stays), and waits while
    the page is hidden (`backOffWait`, `useBackOffRetry`);
  - every screen query sets `retry: false` / `refetchOnWindowFocus: false` itself (`SCREEN_QUERY_OPTIONS`), so the
    exported components behave the same under an app's own `QueryClient`;
  - the timeline keeps at most `MAX_TIMELINE_ROWS` (1,000) rows (then "Load older" stops and says why); a poll that
    shares no row with the screen while the server has more is not merged: "Show the latest" restarts from it; a
    list page never holds more rows than `limit`;
  - screen requests use `redirect: 'error'`; bodies over 5 MB are refused;
  - row keys must be unreserved URL characters `[A-Za-z0-9._~-]` (else the row is left out), on top of L8;
  - control and format characters in DATA values (bidi, zero-width, C0/C1, ESC) are shown visibly
    (`visibleControls`: `␛`, `<U+202E>`), also in json keys and in what Copy puts on the clipboard;
  - labels and cell text are cut before any regex or spread (huge inputs cost nothing); cell `title` ≤ 2,000;
  - `<StrutvaneApp>` sends its `headers` (a bearer token) to screen endpoints only when the manifest is on the
    API's origin.

- **Gate** (`npm.cmd run ci` after `npm ci`, logs `packages/_work/_test-logs/ui-screens-1213-gate{1,2,3}.log`,
  *agent-reported* until the coordinator re-runs it): at 078b2eb (the changeset text edit after it touches no code),
  3 runs in a row green, 02:35 / 02:37 / 02:39 IST: each exit 0, **52 files, 988 passed**, type tests no errors,
  coverage 97.12 / 92.75 / 97.12 / 98.49 (run 3: branches 92.73), tsdown build OK. Baseline before this branch:
  43 files, 736 passed.

### Deviations / decisions taken here (for the coordinator)
1. Unknown screen types are **dropped with a warning** (RFC §3.7), not silently.
2. Rows whose `rowKey` is unusable (empty, `.`, `..`, > 200 chars, or anything but `[A-Za-z0-9._~-]`) are **left
   out of the list** (counted), not a page error, so one bad row never blanks the screen. Stricter than L8 asks:
   slugs with spaces or non-ASCII as row keys are not supported by screens (inspector ids are UUIDs).
3. The active tab is **derived from the filters** (no tab param in the URL); the time range uses `_range`
   (cannot collide with a declared param, which must start with a letter). `fromParam`/`toParam` are sent as ISO
   8601 instants `[now - preset, now]` (RFC does not say the format; months = 30 d, years = 365 d).
4. Widget value formats: `currency` = 2 decimals, no symbol (no currency code in the contract); `percent` = the
   value as a ratio (`0.25` → 25 %). Needs confirming with dashboards.
5. Sidebar order follows `groupSidebar` (group by lowest order, then order, then label), like resources; within a
   group with equal `order` ui sorts by label, the server by id.
6. A 503 is not retried by the client (it asks to come back later): Retry button + automatic retry after
   `Retry-After` (30 s when absent). 429 likewise.
7. CSP: charts colour through React's style object (CSSOM) and widgets set `grid-column` the same way; no `style`
   attribute is authored in markup, no inline `<style>`. Not yet confirmed in a real browser under the framework's
   page CSP (RFC §6.1 "to be confirmed"): needs the e2e run.
9. Not done: an e2e run in a real browser under the framework's page CSP (RFC §6.1); cache tests for sign-out
   then sign-in as another person, and for impersonation, on a screen page (the keys start with actor and tenant
   and the shell clears the cache on both; a workspace switch is tested).
8. Designs (crisp, vivid) need styles for the new hooks (`widget-grid` 12-column grid, `chart-svg` height,
   `screen-layout` side panel); plain has minimal ones.

---

# feat/belongs-to-many-links: many-to-many links in the admin (H-02, hub RFC-0011 accepted 2026-12-12)

Local branch `feat/belongs-to-many` (from ui `origin/main` 0.4.0, d4d4d88), pushed as
`feat/belongs-to-many-links`. No PR, no merge, no `changeset version`. Framework issue #29.

## 2026-12-12 (account A, agent session)
- **Core (`src/core/many-to-many.ts`):** UI-side types mirroring RFC-0011 §1 (`ManyToManyRelation`,
  `ManyToManyPivot`, `ManyToManyCapabilities`; declared here because the `^0.4.0` peer's contracts
  don't have them). `parseManyToManyRelations` (absent → none; not an array / malformed entry →
  dropped with a warning, never a refused manifest; unknown kind → ignored silently; names, keys
  and title field plain identifiers, pivot path a safe path, `maxPerPage` 1–100, three boolean
  capabilities, two different keys, duplicate names dropped). `parseManifest` stores the result as
  `manyToMany` on the descriptor (the raw `relations` member never reaches a component).
  `linkSections` (deny by default: `list` capability + target in this actor's manifest; unknown
  title field → `id`), `linkKeyValue` (each key in the JSON type of the linked resource's `id`
  field; never a changed number past 2^53), `linkProblemKey` (RFC-0011 §3a codes → `ui.links.*`:
  422 `unique`/`unique_combination` and 409 `conflict` → already linked; 422 `not_found` issue →
  record gone/hidden; 403; 404). `isUnknownOutcome` moved to `problems.ts` (shared with the form's
  `keepIdempotencyKey`).
- **React (`src/react/ManyToManyLinks.tsx`):** `RecordLinks` (all sections of a record) and
  `ManyToManyLinks` (one relation). Shown on `ResourceDetail` and under the `ResourceForm` edit
  form (outside the `<form>`, never on create). Lists links from `GET /api/<pivot>?filter[fk][eq]=id`
  page by page (`≤ pivot.maxPerPage`, "Show more", count from `meta.page.total`), titles through
  the target's list API (batched `filter[id][in]`, shared cache with relation labels,
  `useRecordLookup`), "hidden record" for ids the target doesn't return, a link to the record when
  the target allows `view`. Add (attach + target `list`): searchable picker over the target's list
  API (`useTargetOptions`, now shared with the belongsTo picker, pages ≤ both caps), already-linked
  excluded, `POST /api/<pivot>` with typed keys. Remove (detach): confirmation (Cancel focused),
  `DELETE /api/<pivot>/<row id>`. One write at a time, idempotency key kept only while the outcome
  is unknown, errors in the section by code, list reloaded after every write, 401 → sign in again.
  All server text rendered as React text. Catalog keys `ui.links.*` (`src/core/messages.ts`).
- **Tests:** `test/core/many-to-many.test.ts` (parser table + 1,000-run fuzz, parseManifest
  integration + 500-run fuzz, linkSections, linkKeyValue, linkProblemKey, isUnknownOutcome);
  `test/many-to-many-links.test.tsx` (list/count/links/hidden/show more/page caps/empty/failed
  list; deny by default: no `relations`, no `list`, target missing, malformed, list-only, target
  without `list`/`view`; add with typed body, duplicate 422 + reload, 403/422 not_found/409,
  idempotency on retry, search; remove with confirm, cancel, 404/403; HTML as text; edit vs create
  screen; axe; wire test with the real HTTP client: exact URLs, bodies, headers, no `include=`);
  `test/types.test-d.ts` (readonly, kind, required pivot, component props).
- **Changeset:** `.changeset/many-to-many-links.md` (minor). README "What you get" and "Manifest
  fields" updated.
- **Gate** (`npm ci` + `npm.cmd run ci`, logs `packages/_work/_test-logs/ui-h02-1212-gate*.log`):
  runs 4, 5, 6 in a row green, each 43 files / 736 tests, coverage 97.16 / 93.19 / 96.89 / 98.55.
  Runs 2 and 3 before them failed on machine load only (CPU 100% with another agent's framework
  gate: vitest "Timeout waiting for worker to respond" on 10 files; then one `findByRole` timeout in
  the unchanged `ResourceForm.test.tsx`, green alone and in runs 4–6). Run 1 was green too.
- **Against framework 0.4.2 from npm** (`npm install --no-save @strutvane/framework@0.4.2`, then
  `npm ci` to restore): tsc clean, 43 files / 736 tests green, build OK. The committed dev pin stays
  `0.4.0` because `test/packaging.test.ts` requires the dev copy to equal the peer floor (`^0.4.0`).
- **Not done / next:**
  - End-to-end against a real framework that sends `relations` (needs framework
    `feat/manifest-belongs-to-many` released, 0.5.0): then raise the peer per RFC-0011
    Compatibility (the RFC says the first 0.4.N; with the coordinator's 0.5.0 plan it becomes a
    0.5 floor, which `test/packaging.test.ts` will need to follow).
  - Hub RFC-0011 Compatibility text still says "patch in the 0.4 line"; needs an amendment.
  - Design packages (crisp, vivid) may want to style `data-sv-part="links"` / `link` / `link-picker`.

# feat/framework-0.4: @strutvane/ui for the 0.4 core train (2026-12-06)

- Peer `@strutvane/framework` `^0.4.0`, dev dependency `0.4.0`; new `test/packaging.test.ts` keeps
  the peer on one line and the dev pin at its floor. Changeset `framework-0-4.md` (minor, 0.4.0).
- Gate against a local `npm pack` of framework 0.4.0 (framework main 44a8ed5, content e9129fa),
  installed with `--no-save`, `STRUTVANE_TEST_DOCKER=off`: nothing in ui broke. The manifest
  contract is unchanged; 0.4 leaves pure pivots out of the manifest (no screen), and list `meta`
  is read leniently, so the new `meta.truncated` is ignored.
- `package-lock.json` still locks framework 0.3.0: 0.4.0 isn't on npm yet, so CI is red until it
  is. After the lead approves framework 0.4.0: `npm install`, commit the lockfile, re-run the gate.
- Merge order: framework 0.4.0 live → ui → designs → auth → skeleton → installer re-vendor.

# 0.3.0 on this branch (2026-12-05)

- Version **0.3.0**: changesets left pre mode (decision #137, plain 0.x); peer
  `@strutvane/framework` `^0.3.0`, dev dependency the published `0.3.0`. Changeset
  `framework-0-3.md` (minor) plus `api-prefix-laravel.md`, both in CHANGELOG 0.3.0.
- **Blocker outside this repo:** published design-crisp/vivid 0.2.0-next.1 peer on
  `@strutvane/ui ^0.2.0-next.1`, which excludes 0.3.0: they need a release (peer `^0.3.0`)
  in the same train, or apps with a UI fail `npm install` (ERESOLVE).

# fix/api-prefix-laravel: default API base `/api`, like Laravel (2026-12-02)

Decision of the lead (2026-12-02): generated apps serve their API under `/api`, exactly like
Laravel (not `/api/v1`, the 2026-11-30 demo setting).

- Checked: `src/` has no hard-coded API URL. Every request URL comes from `apiUrl` (or
  `authUrl` / `manifestUrl`) through `resolveEndpoints()`, and resource paths from the manifest.
  The only literal was the fallback `DEFAULT_API_URL`, now `/api` (was `/api/v1`).
- TSDoc examples (`endpoints.ts`, `http-client.ts`, `session-client.ts`, `StrutvaneApp.tsx`,
  `DesignProvider.tsx`) and the README use `/api`; a relative `api` is read from the site root.
- `test/core/endpoints.test.ts`: the contract is `/api` → `/api/auth` (and `DEFAULT_API_URL` is
  `/api`); a versioned base `/api/v1` → `/api/v1/auth` still works. The other tests pass an
  explicit `apiUrl="/api/v1"`; they still prove "URLs follow apiUrl" and
  were left as they are (follow-up if wanted: move them to `/api` in one sweep).
- Item 4 of the older list below (test kit `basePath: '/api'` vs `/api/v1`) is now moot: `/api`
  is the decided base, so the test kit and the designs already match.
- Changeset `.changeset/api-prefix-laravel.md` (patch). Gate `npm ci` + `npm run ci`: green,
  40 files, 651 tests.

# NEXT: ui `fix/form-values` (from `main` 2cbf71b = 0.2.0-next.2), updated 2026-12-01

The ui defects of the acceptance run of 2026-12-01 (hub-side report:
`packages/_work/_acceptance/ACCEPTANCE-2026-12-01.md`, app from `npm create strutvane@latest`,
ui 0.2.0-next.2 + framework 0.2.0-next.4). Version bumped to **0.2.0-next.3** (changeset
`form-values-and-related.md`, `npx changeset version`).

## Done
1. **F-03 (blocker) foreign keys sent as text.** Cause: `<select>` yields strings and the form sent
   widget values as they were; the API's `z.number().int()` refused `"12"`. Fix: new
   `src/core/form-values.ts`, the ONE place that decides what is sent: `toApiValue(field, value)`
   coerces every kind (integer/bigInteger/foreign keys with `schema.type: "integer"` → number, safe
   range only; float → number; decimal text kept exact (API accepts number or decimal text);
   boolean → boolean; date → `YYYY-MM-DD`; datetime → UTC `Z` instant (zod `iso.datetime()` refuses
   offsets); JSON object/array text → parsed; enum/text → string; blank → null; uncoercible values
   passed through so validation names them). Edit compares coerced values.
2. **F-04 (blocker) `null` for NOT NULL columns with a default.** Cause: the form sent every field,
   `null` when empty. Fix: `buildPayload()`: on create empty fields are omitted (column default
   applies); a nullable field cleared after a prefilled default is sent as `null`. Edit sends only
   changed fields (PATCH is partial, checked in framework `schemaFromMetadata` mode `update`); a
   cleared nullable field → `null`; clearing a NOT NULL field the record has a value for →
   client "required" before sending (`effectiveRequired`).
3. **F-08 (medium) defaults ignored.** The UI now prefills from `field.schema.default` (standard JSON
   Schema keyword, no contract change), vetted per type (`fieldDefault`). **Upstream gap:** framework
   0.2.0-next.4 `buildAppManifest` (`src/http/app/manifest.ts`, `fullField` / `schemaOf`) drops
   `resources.json`'s `default`, so in a real app F-08 stays visible until the framework adds
   `default` to the field's `schema` (e.g. `{ type: 'boolean', default: true }`). Until then
   booleans start unchecked and are saved as shown (no hidden default).
4. **F-19 (low) related records.** The manifest has no hasMany fields (resources.json `relations`
   has them; the manifest does not pass them on). `relatedLists()` derives the inverse of every
   belongsTo pointing at the resource (plus explicit hasMany fields, de-duplicated), shown as an
   embedded list filtered `filter[<fk>][eq]=<id>` (only if the actor may list the child and the FK
   allows `eq`). belongsTo values on detail pages link to `/<target>/<id>` when the actor may view
   the target. No `?include=` needed.
- Tests: `test/core/form-values.test.ts` (every kind, against a port of the framework's write
  validation; fast-check property for integers), `test/form-acceptance.test.tsx` (the acceptance
  repro on the real manifest + `StrictApi`), `test/detail-related.test.tsx`. Fixtures:
  `test/fixtures/acc-app-manifest.ts` (manifest produced by framework next.4's own
  `buildAppManifest` from the acceptance app's resources.json), `acc-app-resources.ts` (column
  metadata incl. defaults), `strict-api.ts`. Before the fix: 11 of 14 acceptance tests and 5 of 6
  related-record tests fail; the core tests import the new module.
- Docs: README (Forms, Detail pages), changeset, this file.

## Results
2026-12-01, Windows 11, Node 24.21.0, npm 11.19.0 (agent-reported until the coordinator re-runs):
- `npm ci` OK; `npm run ci` 3x in a row green (15:29-15:32): each exit 0, **40 files, 651 passed**,
  0 failed, tsc no errors; coverage 97.21 / 93.2 / 96.8 / 98.49; tsdown build OK.
  (Baseline on 0.2.0-next.2: 37 files, 583 passed.)
- `check-code-rules.mjs` OK; `check-package.mjs` 41 files OK.
- Failures on the way: a first gate series failed lint only (CRLF line endings written by an edit
  script; converted to LF, no code change); a second series was stopped by me to add the
  duplicate-label rule for related lists, then restarted from zero.

## Not done / next
1. Framework (other repo, not touched): emit `schema.default` from resources.json `default`
   (F-08 needs it), optionally `hasMany` fields from resources.json `relations`, and a decimal
   schema. Also F-12 (`Warehous`) shows in the fixture.
2. Coordinator: re-run `npm ci` + `npm run ci` 3x, merge by PR, release 0.2.0-next.3.

## How to verify
```bash
npm ci
npm run ci                                   # 3x in a row
npx vitest run test/form-acceptance.test.tsx test/core/form-values.test.ts test/detail-related.test.tsx
```

---

# NEXT: ui `fix/demo` (from `main` f802ccb), updated 2026-11-27

The demo acceptance run's ui items (hub-side report: `strutvane-demo/ACCEPTANCE.md`) plus the UI
side of `@strutvane/auth` `fix/hardening-2` (auth worktree `strutvane-work/auth-sec2`, its NEXT.md
"changes needed in other packages").

## State on 2026-11-27 (read first)
- **Committed and pushed:** only 4ae59a1 (UI-1 / AUTH-1 / UI-2, below).
- **Everything from 2026-11-27 is UNCOMMITTED files in this worktree**, on purpose: the office git
  identity was active that day, so the lead said no `git commit`, `push`, `gh`, publish or stage.
  The next session commits them by path, signed off, after `node scripts/identity-check.mjs`
  (hub) prints `OK`. Suggested message:
  `feat(ui): account flows for auth hardening-2 (leave impersonation signs out, verify by POST, step-up retry, password reset screens)`.
- These changes follow auth `fix/hardening-2`, which is itself uncommitted: merge/release ui only
  after that auth version is out (the UI keeps working with today's auth too, see "Compatibility").

## Done (2026-11-27, uncommitted)
1. **Leaving an impersonation signs out.** `<StrutvaneApp>` asks `GET {auth}/user` and, while
   `impersonator` is set, shows a banner on every page ("You are using the app as Bob. Signed in by
   Ada.", `data-sv-part="impersonation"`, the design's `Alert` + `Button`) with **Leave
   impersonation**. `session.leaveImpersonation()` sends `DELETE {auth}/impersonate` (CSRF header);
   on 204 the app clears the whole query cache, closes "sign in again", goes to `/` and shows the
   sign-in screen with "You left the impersonation and were signed out…". It never calls `/me`
   or expects the admin back. 401/404 (already gone) → a confirmed `POST /sign-out` first. 5xx /
   offline → the banner stays, "Could not leave the impersonation…", no unhandled rejection.
   Prop `impersonation={false}` never asks (default `true`; a 404 from `/user` = no banner).
2. **Verify email by POST.** New client route `/email/verify/:id/:hash` (`VERIFY_EMAIL_PATH`,
   `<VerifyEmail>`), matched before the session gate, so it works signed in or out (not with
   `auth={false}`). Opening it sends nothing; the button sends
   `POST {auth}/email/verify/:id/:hash?expires&signature` (body `{}`, CSRF header, JSON accept, so
   the engine answers JSON). `verified` → Continue (clears the cache, re-asks `/me`, goes to `/`);
   `set-password` → link to `/reset-password/:token`; `signature_expired`, `invalid_signature` /
   404, 429 (server wait), 5xx and offline each have their message and keep the button.
3. **`password_confirmation_required` (423).** Core `withPasswordConfirmation(action, confirm)`
   (`src/core/step-up.ts`): on 423 ask once, retry the action exactly once; a second 423 goes to
   the caller (no prompt loop); cancel → `PasswordConfirmationCancelledError`; other errors pass
   through. React: `<PasswordConfirmDialog>` + `usePasswordConfirmation()`
   (`src/react/PasswordConfirmation.tsx`): wrong password (`invalid_credentials`) keeps the dialog
   open, clears the field, never retries the action; 429 shows the wait; concurrent actions share
   one dialog; unmount cancels pending waits. `<StrutvaneApp>` provides `useSession()`
   (`src/react/session-context.ts`: `client`, `actor`, `withPasswordConfirmation`) to app routes
   and renders the dialog. Session client: `confirmPassword`, `createApiToken`,
   `passkeyRegistrationOptions`, `registerPasskey` (bodies validated; a malformed 2xx →
   `internal_error`). The UI has no token or passkey SCREENS of its own; apps build them with
   `useSession()` (README example).
4. **Demo fixes still match the framework runtime branch** (read-only `strutvane-work/fw-runtime`
   cd6f01e, its NEXT.md "URL contract" and the FW-3 demo-layout test): API `/api/v1`, auth
   `/api/v1/auth`, manifest at the origin's `/.well-known/strutvane.json`. Cross-checked by running
   fw-runtime's own blog fixture app and parsing its manifest with this branch's `parseManifest`:
   200, ok, 0 errors, 0 warnings (resources `posts`, `authors`); a zero-resource manifest is also
   accepted (the shell shows, no error). `resolveEndpoints({ apiUrl: '/api/v1' })` on
   `http://localhost:3000/customers/7` → `/api/v1`, `/api/v1/auth`, `/.well-known/strutvane.json`.
   No code change needed for item 4.
5. **Password reset screens** (second agent, same day, also uncommitted).
   - `/forgot-password` (`<ForgotPassword>`, `FORGOT_PASSWORD_PATH`), linked from the full sign-in
     screen ("Forgot your password?", `data-sv-part="forgot-password-link"`; not from the
     "sign in again" dialog, which protects a draft). `POST {auth}/forgot-password` `{ email }` with
     the CSRF header. Always the same "if an account exists for that email address, we have sent it
     a link" page: the client never reads the 2xx body, and the page never echoes the address
     (test: the markup after a known and an unknown address is byte-identical). 422 → "enter a
     valid email address" on the field (format only); 429 → server wait; 404 → "password reset is
     not available here"; 5xx / offline → standard messages; the form stays.
   - `/reset-password/:token` (`<ResetPassword>`, `RESET_PASSWORD_PATH`), matched before the session
     gate (works signed in or out; not with `auth={false}`). New password + confirmation (both
     `autocomplete="new-password"`); a mismatch is caught before any request. `POST
     {auth}/reset-password` `{ token, password }`: token only in the body, never in a requested URL,
     the title or the DOM; sent with `referrerPolicy: 'strict-origin'` so the page address (which
     holds the token) is not copied into the API's logs via `Referer` (the Origin header is
     unaffected, so CSRF/origin checks still pass). 204 → cache cleared, `/me` re-asked (auth ended
     every session of the account), the link's URL REPLACED by `/`, sign-in with "Your password was
     changed and you were signed out everywhere…". 422 `invalid_token` → form gone, "not valid or
     has expired" + link to `/forgot-password`. 422 `weak_password` / `validation_failed` → issues
     on `password` shown on the field via `ui.resetPassword.issue.<code>` (`required`, `too_short`,
     `too_long`, `compromised`, `check_unavailable`), else the server's own text; issues on other
     fields → form message; no issues → "Choose a different password.". 429 / 404 / 5xx / offline
     handled; both fields cleared after every failure; focus moves to the field with the error.
   - Prop `passwordReset` (default `true`): `false` removes the link and both screens (their paths
     fall through). Session client: `requestPasswordReset(email)`, `resetPassword({ token,
     password })`, type `PasswordResetInput`. `<Link>` is now a plain anchor outside a `<Router>`
     (it threw before), so `<SignIn forgotPasswordPath>` and the new screens work standalone.
   - Auth reference: `strutvane-work/auth-sec2` `src/engine/http/routes.ts` (`/forgot-password`,
     `/reset-password`, 200 `{status:'sent'}` / 204), `src/engine/services/password-reset.ts`,
     `src/engine/password/rules.ts` (issue codes), `src/engine/errors.ts` (statuses).
   - Docs: README (prop row, routes, two "Account flows" bullets), CLAUDE.md invariant,
     `docs/design-contract.md` (hooks `forgot-password`, `reset-password`, `forgot-password-link`;
     `AuthLayout` row; no new slot), changeset `auth-account-flows.md` extended.
   - Tests: `test/password-reset.test.tsx` (29) and `test/core/password-reset-client.test.ts` (7).
- Also: `SignInForm`'s `session` prop needs only `signIn` (`Pick<SessionClient, 'signIn'>`).
- Docs: README (props table `impersonation`, "Account flows" section with a `useSession()`
  example), CLAUDE.md invariants, `docs/design-contract.md` hook table (`verify-email`,
  `confirm-password`, `impersonation`; no new slot, existing `Alert`/`Button`/`Dialog` skins). Changeset `.changeset/auth-account-flows.md` (minor; pre mode
  `next`).
- Tests: `test/core/account-client.test.ts` (17: client calls, URLs/encoding, CSRF header,
  malformed bodies, step-up helper), `test/account-flows.test.tsx` (21: the three flows end to end
  in `<StrutvaneApp>` against a fake that behaves like auth hardening-2, incl. wrong password,
  cancel/Escape, second 423, 429, concurrent prompts, unmount, axe on the banner, the verify screen
  and the dialog).

## Results (2026-11-27, Windows 11, Node 24.21.0, npm 11.19.0; agent-reported until re-run)
- **After the password-reset screens (latest state of this worktree):** `npm run ci` 3× in a row
  green (series 2, 11:46–11:49): each exit 0, **37 files, 583 passed**, 0 failed; coverage
  97.07 / 92.92 / 96.72 / 98.42; tsc no errors; tsdown build OK; `check-code-rules.mjs` OK;
  `check-package.mjs` 41 files OK. Series 1 run 1 was red only under machine load (CPU 100% from
  other sessions' framework `fw-env` and installer docker e2e gates): `RelationPicker.test.tsx`
  "Load more…" and `ResourceForm.test.tsx` "create mode renders the right control…" hit their 1 s
  `waitFor`; both files then passed alone (37/37), and the series was restarted from zero once load
  was below 60% (loads at start of runs: 40 %, 15 %, 19 %). No test, assertion or timeout changed.
- Earlier the same day (before the password-reset screens), for the first four items:
- `npm ci`: OK (framework 0.2 now resolves from npm; no tarball workaround needed).
- `npm run ci` (biome → tsc → vitest + coverage → tsdown) 3× in a row:
  - **green 3/3 in a row (runs 4, 5, 6)**: each exit 0, 35 files, **547 passed**, 0 failed;
    coverage 97.06 / 92.8 / 96.63 / 98.42 (statements / branches / functions / lines; floor
    90/85/90/90); tsdown build OK each time. CPU load before the runs: 8 %, 37 %, 19 %.
  - Earlier series: runs 1 and 2 green (same numbers), **run 3 red** under machine load: 5
    Vitest workers failed to start ("Timeout waiting for worker to respond") and
    `conveniences.test.tsx > Back returns to the list with its page restored` was still on
    "Loading…" at its 1 s `findByText`. That file then passed alone 3/3 (18/18) and the full
    series was restarted from zero (runs 4–6 above). No test or timeout was changed. If it
    comes back on a quiet machine, give that first `findByText` the app-boot budget the other
    StrutvaneApp tests use.
  (Before this work: 33 files, 509 passed.)
- `node .github/scripts/check-code-rules.mjs`: OK; `check-package.mjs`: 41 files OK.
- tsdown prints the existing `UNRESOLVED_IMPORT node:path` warnings for `src/testing/checks.ts`
  (neutral platform); unchanged, not errors.

## Failures on the way (fixed)
- Password-reset tests, first draft (test fixes only): React 19's `useId` format (`_r_1_`) was
  missing from the id-blanking regex of the "identical page" comparison; the standalone test had
  two "Email" fields on one page (scoped the query to the forgot form).
- First test draft: two wrong expectations (the `/user/` filter excludes `GET /user`; an
  `auth={false}` app with a signed-out fake fails its manifest). Test fixes only.
- Biome: components defined inside tests (`noComponentHookFactories`), moved to module level;
  `--isolatedDeclarations` needed an explicit `Context<…>` type on `SessionContext`.

## Compatibility
- With auth before hardening-2: `/user` exists (native engine), so the banner works; the old
  "leave" answered 204 and started an admin session; the UI now shows sign-in anyway (safe, one
  extra sign-in). The verify screen needs the POST route from hardening-2 (old auth: the GET
  verified; a POST is 404 → "This link is not valid").

## Not done / next
1. Commit (identity-check OK first), push `fix/demo`; coordinator re-runs `npm ci` + `npm run ci` 3×.
2. Password reset follow-ups (optional): (a) the verify screen's POST could use the same
   `referrerPolicy: 'strict-origin'` (its page URL holds the link signature); (b) add
   `forgot-password` / `reset-password` to the testing kit's reference screens (`src/testing/
   screens.tsx`, needs the two endpoints in `reference-api.ts`) so designs' conformance runs cover
   them; (c) the skeleton must not register server routes at `/forgot-password` or
   `/reset-password/*` that would shadow the SPA (same as item 3); (d) a reload of
   `/reset-password/:token` sends the token to the app's own web server in the page request
   (inherent to the mailed-link design, same as Laravel): the skeleton's access log should not log
   that path's segment.
3. Auth mails the verification URL at `{appUrl}/email/verify/…` while the engine serves
   `{api}/auth/email/verify/…`: this branch's screen bridges that. The skeleton must not register a
   server route at `/email/verify/*` that would shadow the SPA.
4. Carried over: the test kit (`createReferenceApi` default `basePath: '/api'`, `screens.tsx`) still
   uses `/api`; move it to `/api/v1` together with design-crisp and design-vivid in one change.
   UI-3 (built CSS 0 kB under the CSP) belongs to the skeleton and the design packages. The
   cross-package e2e test (ACCEPTANCE item 6) is not in this repo yet.
5. Optional: a reference-API screen with the impersonation banner for the designs' conformance run
   (it uses existing `Alert`/`Button` skins, so designs need no new slot).

## How to verify
```bash
npm ci
npm run ci                                   # 3x in a row
npx vitest run test/account-flows.test.tsx test/core/account-client.test.ts
npx vitest run test/password-reset.test.tsx test/core/password-reset-client.test.ts
node .github/scripts/check-code-rules.mjs && node .github/scripts/check-package.mjs
```

# NEXT: ui v2 (`v2/behaviour`), 2026-11-18

## Done (this commit): the framework 0.2 error model
- Peer and dev dependency `@strutvane/framework` `^0.2.0-next.0` / `0.2.0-next.0` (CONSISTENCY #128).
  The one-kernel patch (`release/0.2/patches/ui/0001-…`) was already applied in 5473ccf.
- Every code the UI produces or compares is lowercase `snake_case` (#123): synthetic problems by
  status (401 `unauthenticated`, 403 `forbidden`, 404 `not_found`, 409 `conflict`, 413, 419
  `csrf_token_mismatch`, 422 `validation_failed`, 429 `rate_limited`, 503 `service_unavailable`,
  else `internal_error`), `NETWORK_ERROR_CODE` = `'network_error'`, new `INTERNAL_ERROR_CODE`.
  Catalogue keys are lowercase; `catalogKey` still retries the lowercased code only because the
  framework accepts an app's own uppercase code until 0.3 (drop the retry in 0.3).
- Every issue carries `field` (#69): parsed issues are placed by `path` first, then `field` (#118,
  and the framework's own TSDoc: `path` is the source of truth), and `field` is rebuilt from the
  winning path. Client validation and the reference API send `field` too. New `pathToField()`.
- `test/error-codes.test.ts`: TypeScript-parser scan of `src/` string literals fails on any uppercase
  code (pattern + the framework's `LEGACY_ERROR_CODES`) or uppercase `ui.problem.code.*` key;
  every synthetic code is checked against framework 0.2 `PROBLEM_CODES`.
- Docs: README, `docs/migrating-from-v1.md`, CLAUDE.md; changeset `lowercase-error-codes.md`
  (minor). Hub RFC-0003 amended in the hub repo.

## Done: deterministic search debounces (after a load-induced flake)
- The coordinator's re-run of a9e8751 failed `ResourceList › search goes to the server (debounced)`
  under heavy load: the 300 ms debounce plus rendering outlasted `waitFor`'s 1 s budget. Typing
  slower than the debounce could also split one word into two requests (the old test only checked
  `<= 2`).
- Whole class fixed: every screen test that types into a debounced search (list search, command
  palette, relation picker, the filter-chip test) now runs `useDebouncedValue` on a manual clock
  (`test/debounce-clock.ts`, wired with `vi.mock`). Time moves only on `debounceClock.advance()`.
  The list and picker tests now prove: no request at debounce − 1 ms, then **exactly one** request
  carrying the whole word, and nothing pending afterwards.
- The real hook is proven on fake timers in `test/debounce.test.tsx` (fires once, `delay` ms after
  the last change; unmount cancels), next to a check that the manual clock behaves the same.
- Not changed: tests that sleep briefly and then assert that nothing *more* happened (ResourceList
  callbacks/URL, ResourceForm single submit, StrutvaneApp switch/sign-out). Load can only make them
  pass more easily, never fail, so they are not this flake.

## How it was verified
- Debounce fix: gate 2 of 3 green before a STOP (usage limit); run 3 not done. Re-run `npm run ci` 3× before merging.
- Against framework `main` 6dfc239 (0.2.0-next.0, not on npm): built and `npm pack`ed in a
  scratchpad worktree, then `npm ci` is impossible (see below), so the dependencies came from the
  committed lockfile plus `npm install --no-save --ignore-scripts <tarball>`. `package.json` and
  `package-lock.json` were not changed by it.
- `npm run ci` 3× in a row green (Windows, Node 24.21): 496 tests, coverage
  97.06/92.9/96.42/98.4; `check-code-rules.mjs`, `check-package.mjs` (41 files), publint --strict,
  attw esm-only, `npm audit --omit=dev` 0 (see `RELEASE-READINESS.md` R1, R2, R5). Two earlier
  attempts failed only on Vitest worker-start timeouts while the machine sat at 100% CPU from other
  jobs; nothing changed before the green 3×.

## Next
1. **After `@strutvane/framework` 0.2.0-next.0 is on npm:** `npm install` to add the framework to
   `package-lock.json` (it has no framework entry today, so `npm ci` fails with ETARGET), commit
   the lockfile, then `npm ci && npm run ci`.
2. `changeset version` with the core train (pre mode `next`; this changeset is `minor`), when the
   coordinator versions the train.
3. R3: written threat model and a `security-reviewer` pass. R6: installer e2e.
