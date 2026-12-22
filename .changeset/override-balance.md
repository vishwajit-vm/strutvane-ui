---
'@strutvane/ui': patch
---

Stricter checks for design token and public override values. `isSafeCssValue` (used by
`defineDesign`, `overrideProblems` and `safeOverrides`) now also refuses values with unbalanced
`()` or `[]`, an unclosed `'` or `"` quote, `@` (such as `@import`), a comment closer, control
characters or newlines, and `url(`, `image(`, `image-set(`, `src(`, `cross-fade(`, `element(` or
`expression(`. A refused override is dropped from the generated stylesheet, as before; a design
with such a value fails `defineDesign`. The `fontSans` message from `overrideProblems` now names
the new rules.
