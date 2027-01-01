---
"@strutvane/ui": patch
---

The top bar's bare "Sign out" button is replaced by a **user menu**, the new default: the person's initials and name open a menu that says who is signed in (name, email), their roles across the app and in the current workspace, and, while an admin impersonates them, who did it with **Leave impersonation**; then **Profile**, **Security**, the app's own `userMenuItems`, the theme and **Sign out**. The workspace select becomes a **workspace switcher** that stays usable with many workspaces (search from 8, the current one first, at most 50 shown). New **Profile** (`/user/profile`) and **Security** (`/user/security`) pages use `@strutvane/auth`'s existing routes: password change, two-factor setup with a QR code drawn in the page and recovery codes, passkeys, browser sessions and API tokens, each shown only when auth reports the feature on. `account={false}` turns the two pages off. Every new element carries a `data-sv-part` hook, and neutral fallback rules keep existing designs usable until they style them.

This is a patch, not a minor, on purpose: nothing existing is removed or changed in type (only additions: new props, components and exports), and a 0.7.0 would fall outside the design packages' `^0.6.0` peer range and break their installs.
