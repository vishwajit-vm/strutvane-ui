---
"@strutvane/ui": patch
---

The app shell mounts once: the manifest finishing loading (or reloading after a workspace switch) now only updates the navigation and the page, so a user menu, workspace switcher or search opened in the first moments stays open (#53).
