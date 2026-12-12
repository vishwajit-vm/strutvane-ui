---
'@strutvane/ui': minor
---

Add-ons can now have admin pages without shipping any UI code: the admin draws them from the manifest (hub RFC-0016). The inspector and dashboards are the first to use this.

When the framework's manifest lists admin screens (the optional `screens` and `navigation` members, sent from framework 0.5), the admin adds each one to the sidebar (under its group), to the command palette and to the home page, and opens it at its own address, such as `/inspector` or `/dashboards/sales`. Two kinds of page are drawn, in the look of your design:

- **Timeline** (`table-timeline`, the inspector): a newest-first table with "Load older", tabs, filters and an optional time range. Filters and tabs live in the page address, so a filtered view can be bookmarked and shared, and Back works. A row opens a details panel beside the table; "Same request"-style links open related entries. When the page asks to refresh, it updates every 10 seconds or more, only while the page is visible, and new entries appear on top.
- **Dashboard** (`widget-grid`): number, line chart, bar chart and table cards. One period control for the page (the periods all cards share), kept in the address (`?period=30d`); a card with other periods has its own. Cards load on their own (at most 4 at a time), so one slow or forbidden card never blanks the page. Charts are drawn by the admin with your design's chart colours, and every chart also has its data as a table for screen readers.

Safe by default:

- Only what the server lists for you is shown: a page you may not open is "not found or no access", exactly like an unknown address. The server still checks every request.
- Every label and every value (including recorded requests, SQL and error messages) is shown as text, never as HTML. Invisible direction-changing characters are removed from labels.
- Pages read only from your own site: an address in the manifest that points elsewhere is refused, and so is a screen with a malformed entry. A broken entry is skipped with a warning; it never breaks the rest of the admin.
- An entry id that is empty, `.` or `..` is never put into an address.
- Clear messages for every problem: nothing here yet, nothing matches these filters (with "Clear filters"), an entry that no longer exists, too many requests (asked again after the server's wait), temporarily unavailable (with Retry), and the server's own explanation for a refused filter, next to that filter.

With a framework that sends no screens (0.4), the admin looks exactly as before.

New exports: `ScreenPage`, `TableTimeline`, `WidgetGrid`, `ScreenValue`, `TrendChart` (`@strutvane/ui/react`), and from the core `parseManifestScreens`, `screensOf`, `navigationOf`, `screenAt`, `createScreenClient`, `fillEndpoint` and the screen types (`UiScreen`, `TableTimelineScreen`, `WidgetGridScreen`, `NavigationLink`). New catalog keys `ui.screen.*`.
