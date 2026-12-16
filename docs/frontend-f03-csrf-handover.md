# F03 browser session handover

Backend branch: `feature/B12-f03-csrf-contract`.

Login and MFA verification set `refresh_token` as HttpOnly at `Path=/api/v1/auth` and readable `csrf_token` at `Path=/`. Both use `SameSite=Lax` and become Secure in production. Refresh rotates both cookies. Logout returns 204, revokes the session, and clears both current paths and the legacy auth-scoped CSRF cookie.

Use `credentials: 'include'` for login, `GET /api/v1/auth/csrf`, refresh, and logout. If the SPA shares the API hostname, read `csrf_token` from `document.cookie`. If it uses a different hostname within the same site, call `GET /api/v1/auth/csrf` after login and reload; its no-store `{ "csrfToken": "..." }` response provides the `x-csrf-token` header value. Fetch a fresh token after every refresh. The endpoint returns 401 for an absent, rotated, revoked, expired, or disabled session. Do not persist the token or log it.

The backend must list the exact frontend origin in `CORS_ORIGINS`; credentialed CORS does not allow a wildcard. `SameSite=Lax` does not send cookies for a cross-site fetch, so a deployment on different sites needs a same-origin proxy or an approved cookie-policy design. Local browser tests should use the same host spelling for both apps, such as `localhost` on different ports, rather than mixing `localhost` and `127.0.0.1`.

Browser acceptance: login sets the two cookies with the paths above; reload obtains CSRF and refreshes the session; refresh sends the refresh cookie and `x-csrf-token` and rotates both; logout sends the header, returns 204, clears the cookies, and a later CSRF bootstrap returns 401. Backend integration tests exercise these server behaviors; browser verification is still required.
