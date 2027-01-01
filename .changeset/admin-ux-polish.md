---
"@strutvane/ui": patch
---

Admin UX fixes from a newcomer's walk through a fresh app:

- **Related lists keep their scope.** The list under a record (a customer's orders) showed its parent filter as a removable "Customer is 3" chip: removing it, or Clear all, listed every customer's orders under this customer, and a new filter on the same field replaced it. The parent filter is now the list's fixed scope, its one-value column is hidden, and only the viewer's own filters are chips.
- **The title cell links to the record**, so a record opens in a new tab (Ctrl/Cmd+click, middle click), its link can be copied, and Tab reaches it. A plain click still goes through `onView`. Designs can style it through `data-sv-part="record-link"`.
- **Tab titles name the page** (`Invoices · Acme`, `New invoice · Acme`, `Invoice · Acme`) instead of the app's name on every page (WCAG 2.4.2). A record's own title is never used: tab titles stay in the browser history and in shared screens.
- **Filter values fit the field:** Yes/No for booleans, the enum's values for `is` / `is not`, a date picker for dates, and a date-and-time picker for timestamps (sent as the ISO instant the API requires; a typed `2027-01-01` was refused). The form starts on the first field that isn't the id, and switching fields clears the old value.
- **Numbers with thousands grouping:** `1,250.50` was refused, and in German `1.250` was read as 1.25. A well-formed grouping for the locale (`1,250.50`, `1.250,50`, `12,50,000`, `1 250,5`) is now read as the number; anything ambiguous is still refused, never guessed.
