---
"@strutvane/ui": patch
---

Design-contract hooks the Strata design review asked for (designs can't change markup). Every addition is backwards compatible: a design that doesn't style a new hook looks as before.

- **The page follows the theme:** the generated stylesheet sets `color-scheme` and the `bg` token on `:root[data-sv-theme]` (zero specificity, so an app's own `html { background }` wins), and the outermost `<DesignProvider>` keeps `data-sv-theme` on `<html>` in step, so the page scrollbar and overscroll area are dark in dark mode. **Embedded admins:** this sets the page background; pass `documentTheme={false}` (or `designStylesheet(design, { documentTheme: false })`) to leave `<html>` and its background alone.
- **List columns:** every `th`/`td` carries `data-sv-type` (the field type); numeric columns also `data-sv-align="end"` (new `columnHints()` in `@strutvane/ui/core`).
- **Enum values** render as the `Badge` skin (tone `neutral`) in lists and records (`EnumCell`); record fields carry `data-sv-type`.
- **Long cell values:** each list cell's content sits in `<span data-sv-part="cell-value">`, so a design can truncate it; a cut-off value gets its full text as `title` on pointer enter.
- **Tooltip slot (optional):** `skins.Tooltip` themes tooltips; the plain bubble, with neutral fallback CSS in every generated stylesheet, is used when a design has none. The Back button uses `<WithTooltip>` (keyboard focus and hover with a close grace period, Escape dismisses from anywhere) instead of a native `title`.
- **Sticky table header:** the list's scroll box carries `data-sv-viewport="table"` and the `<thead>` `data-sv-part="table-head"`; the contract documents the bounded-viewport approach, and the plain design implements it.
- **Drawer close button:** `ShellProps.closeNav` is a labelled close button ("Close", named "Close menu") for the mobile drawer; it returns focus to the menu button.
- **Customizable select:** where the browser supports `<selectedcontent>`, every single-choice `Select` gets `<button><selectedcontent></selectedcontent></button>` as its first child (never during server rendering or hydration, so the markup matches).
- **Fix:** `customPropertiesFor` really skips at-rules (`@media`, `@supports`, `@layer`, nested ones, statement at-rules) and nested rules, and honours CSS escapes and bad strings, so a print-only token no longer leaks into the contrast check.
