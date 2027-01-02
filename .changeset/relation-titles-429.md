---
"@strutvane/ui": patch
---

Fix (#60): a record's detail page no longer sends one request per relation title, and a title that fails to load no longer shows the raw foreign key as if it were the name.

- **Titles come with the record.** The detail page asks for the record with its belongsTo relations embedded (`GET /encounters/12?include=patient,doctor,department`), so an encounter with four foreign keys costs one request instead of five. The include names follow the framework's rule for a foreign key (`doctor_id` → `doctor`, `from_warehouse_id` → `fromWarehouse`), at most five, only for targets this user may list. A name the server refuses (422 `include_not_allowed`) is dropped and the rest asked again once; any other refusal (422, 400, 403) falls back to the plain request. Either way it is remembered per resource for the session, so a server without includes costs one extra request per resource, never a broken page. Only the built-in HTTP client sends `include`; a custom `ResourceApi` keeps the plain `get`, and its interface is unchanged.
- **Fewer, gentler lookups for the rest.** Titles that aren't embedded still go through the batched lookup, which now shares one in-flight request per id and sends at most four single-record requests at once (when the target has no `filter[id][in]`), and a failed request fails only its own id.
- **429 is retried.** A title lookup answered 429 is asked again after the server's `Retry-After` (else 2 s, then 4 s; at least 1 s, at most 30 s per wait), twice at most.
- **Failures are visible.** The relation cell shows "Loading…" while it asks, "#4361 (name could not load)" when the lookup gave up, and "#4361 (not available)" when the server didn't return the record (deleted, or hidden from this user), instead of the bare id. The texts are new catalog keys `ui.cell.relationLoading`, `ui.cell.relationFailed` and `ui.cell.relationMissing`; each state carries `data-sv-part="relation-state"` and `data-sv-state` for designs.
