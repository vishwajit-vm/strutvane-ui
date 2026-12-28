# feat/board-calendar-screens: board and calendar screens + list view modes (hub#102)

Worktree `packages/_work/ui-board-calendar`, branch `feat/board-calendar-screens` from `main` 85e355a.
Hub issue vishwajit-vm/strutvane#102 (RFC-0037 gaps G3 and G4): ui renderers for the `resource-board` and
`resource-calendar` screen types (type version 1) served by `@strutvane/resource-views`, and the list
view-mode registry (`listViews`). Minor changeset `board-calendar-screens.md`; not versioned.

## Done (agent-reported until the coordinator re-runs the gate)
- Core (`src/core/resource-views/`): parsers (deny by default), `checkResourceView` (fail closed against this
  actor's descriptor), `sendMove` (the one write path: descriptor path, entry columns only, body copied once
  then checked), ports of the add-on's client modules (positions, query, keyboard, state, calendar).
- `ResourceApi.listSearch` (HTTP client implements it); `ApiProblemError.retryAfter`.
- `src/core/list-views.ts` + `ListViewSwitcher` + `StrutvaneApp` props `listViews` and `timeZone`.
- React: `ResourceBoard`, `ResourceCalendar`, `resource-view-kit.tsx`; `ScreenPage` dispatches the new types.
- Messages (`resource-views.client.*`, `ui.resourceView.*`), neutral fallback CSS, design-contract hooks,
  README, CLAUDE.md invariant.
- Tests: vendored vectors (`test/fixtures/resource-views-client-vectors.json`, from the add-on's
  `feat/resource-views-0.1` at 2dc18bb) 41/41; core 53; board 28; calendar 14; list views 3; type tests.
  A preliminary full suite run was green before the last fixes; lint was then fixed (CRLF from an editor
  script, one regex).

## Security review follow-ups (done, each with a test)
- Try again resends the unconfirmed steps with their original bodies, row keys and idempotency keys.
- One write per row: moving and shifted rows are held until their requests end (also across range reloads).
- Moves stop between steps when the screen goes away; a 429 waits for `Retry-After` before reloading or
  offering Retry (moves and reads); calendar paging is capped per query and stops when pages repeat.
- `checkResourceView` also checks the written columns' types; lane label keys only from `resource-views.*`.
- Tests after the fixes: board 34, calendar 17, core 55, vectors 41, list views 3, types 15 (agent-reported).

## Next
1. Gate under lane b: `npm ci`, then `npm run ci` 3x in a row via
   `cmd //c "C:\personal_projects\strutvane\packages\_work\capped-b.cmd npm run ci"` with the
   `.gate-lock-b` mkdir lock (always rmdir).
2. identity-check (exit code), commit `-s`, push, open the PR (held; do not merge).

## How to verify
`npx vitest run test/core/resource-views-vectors.test.ts test/core/resource-views.test.ts test/screens-board.test.tsx test/screens-calendar.test.tsx test/list-views.test.tsx test/types.test-d.ts`, then the full gate.
