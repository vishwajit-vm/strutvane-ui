---
'@strutvane/ui': minor
---

A record's many-to-many links can now be seen and changed in the admin, for example a product's tags (hub RFC-0011, acceptance H-02).

When the framework's manifest describes a many-to-many relation (the optional `relations` member, sent by the framework release that carries RFC-0011), the record's detail and edit screens show a section for it:

- **The linked records**, by the related resource's title field, read page by page from the pivot table's own API ("Show more", never more than the server's `maxPerPage` per page), with a count when the server gives one. A linked record opens its own page when you may view it. A record you may not see is shown as "hidden record", never dropped.
- **Add a link**: search the related records, pick one and add it. **Remove a link**: after a confirmation; the related record itself is not deleted. Links save at once, apart from the form's Save button, and the section says so.
- Only what the manifest allows is shown: no section when you may not list the links, no Add or Remove without the matching permission. The server still decides every request; its refusals show as clear messages (already linked, no permission, the record is gone), and the list then reloads.
- With a framework that doesn't describe relations yet (0.4), the screens look exactly as before. A malformed relation in the manifest is skipped with a warning instead of breaking the admin.

New exports: `RecordLinks` and `ManyToManyLinks` (`@strutvane/ui/react`), `useTargetOptions` and `useRecordLookup` (shared with the relation picker), and from the core `parseManyToManyRelations`, `manyToManyRelationsOf`, `linkSections`, `linkKeyValue`, `linkProblemKey`, `isUnknownOutcome` and the `ManyToManyRelation` types. New catalog keys `ui.links.*`.
