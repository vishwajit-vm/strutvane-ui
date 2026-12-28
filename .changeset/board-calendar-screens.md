---
'@strutvane/ui': minor
---

Board and calendar screens (hub RFC-0037, hub#102). `parseManifest` keeps the `resource-board` and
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
