---
'@strutvane/ui': patch
---

Signing in at `/login` now lands on the home page instead of "This page does not exist" (0.3 acceptance G-02), and opening `/login` while signed in goes home, replacing the history entry (an app route at `/login` still wins). The default home page links to every section the person can open (the sidebar's entries), so `/` is a real landing page (F-17). No new public API; designs can style the list through `data-sv-part="home-sections"`.
