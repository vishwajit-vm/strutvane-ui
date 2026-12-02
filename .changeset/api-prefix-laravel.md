---
'@strutvane/ui': patch
---

The default API base is `/api`, like Laravel and the framework's routing default (decision of 2026-12-02): `DEFAULT_API_URL` is `/api` (it was `/api/v1`), so an empty `apiUrl` calls the API at `/api`, auth at `/api/auth/*`. The README and examples use `/api`. A versioned base (`apiUrl="/api/v1"`) still works as before; every URL still comes from `apiUrl` (or `authUrl` / `manifestUrl`) and the manifest, never from a literal.
