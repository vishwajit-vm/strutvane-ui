---
"@strutvane/ui": minor
---

For `@strutvane/framework` 0.4 (the 0.4 core train).

- The `@strutvane/framework` peer dependency is now `^0.4.0`. A 0.x minor is a new release line, so ui 0.4 goes with framework 0.4, and ui 0.3 stays with framework 0.3.
- No API changes in ui. With framework 0.4, a pure pivot table (for example `product_tag`) is left out of the manifest, so the admin no longer shows a screen or sidebar entry for it; its API is still served.

**Upgrading:** move `@strutvane/framework`, `@strutvane/ui`, your design (`@strutvane/design-crisp` or `@strutvane/design-vivid`) and `@strutvane/auth` to `^0.4.0` together, run `npm install`, then `node strut migrate`.
