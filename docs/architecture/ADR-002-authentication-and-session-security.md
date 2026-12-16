# ADR-002: Authentication and session security

- Status: accepted for M02
- Date: 2026-10-12

## Decision

Use Node.js `scrypt` password hashes with per-password random salts. Issue 15-minute HMAC-SHA256 access tokens and opaque 30-day refresh credentials. Store only HMAC digests of refresh, reset, invitation, CSRF, and recovery credentials. Rotate refresh credentials on every use; detected reuse revokes the whole session family.

Refresh credentials use an HttpOnly, SameSite=Lax cookie. A separate readable SameSite=Lax CSRF cookie must match `x-csrf-token` for refresh. Cookies are Secure in production. Browser origins are restricted by `CORS_ORIGINS`; wildcard production CORS is invalid configuration.

F03 integration amendment (2026-12-16): the refresh cookie remains scoped to `/api/v1/auth`, while the readable CSRF cookie uses `Path=/` so a same-hostname SPA can read it. A credentialed, no-store `GET /api/v1/auth/csrf` returns the current validated CSRF value for a separate frontend hostname. Logout clears the current paths and the old auth-scoped CSRF cookie. SameSite=Lax still requires a same-site deployment or a same-origin proxy; changing cookie path alone does not enable cross-site cookies.

Owner and admin accounts require RFC 6238 TOTP. TOTP secrets are encrypted with AES-256-GCM using a separately configured key. Recovery codes are displayed once and stored only as digests. Owner bootstrap uses a high-entropy deployment secret and a locked singleton database record.

Authentication authorization reloads the user role/status from the database, so disabling or changing a role invalidates existing access-token authority immediately. Sensitive changes and audit events share one database transaction. Database triggers reject audit update/delete even though the M01 runtime principal has general table DML grants.

## Consequences

The local notification adapter deliberately sends nothing; integration tests capture invitation/reset credentials in memory. A production delivery provider remains blocked by B-005. HMAC signing requires careful secret distribution and rotation; asymmetric signing can be reconsidered when multiple independently deployed verifiers exist.
