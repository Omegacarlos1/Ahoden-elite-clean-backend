# M12 customer self service gap closure

## Status and scope

- Status: **IMPLEMENTED WITH BLOCKED VERIFICATION** (15 December 2026)
- Branch: `feature/B12-customer-self-service`
- PRD mapping: 3; 4.1 customer booking, contact and confirmations; 4.9 personal data and security; 6 email integration; 8 QA.
- Prerequisites: M11 remains technically blocked. The client approved the M12 handoff on 15 December 2026; production activation is not authorized.

## Acceptance evidence

| Criterion | Evidence | Result |
| --- | --- | --- |
| Customer profile and address changes | Customer role, ownership, strict field validation, transaction with audit; address soft deletion retains historical quote references | Local MariaDB PASS |
| Availability read | Owned address, active service/zone/price/hours/policy/free slot; range bounded to 31 days; quote and booking recheck | Local MariaDB PASS |
| Customer notifications | Booking transaction inserts one in-app notice and email outbox row; customer list is owner scoped | Local MariaDB PASS |
| Contact form | Strict public input, rate limit, transactional storage and outbox insert | Local MariaDB PASS; production route disabled |
| Email delivery | Resend adapter with idempotency key and bounded retry worker; fake adapter failure/recovery test | Fake PASS; provider sandbox and live delivery BLOCKED |
| MySQL 8.4 and prerequisite regression | GitHub Actions run 49638464536 passed 13 fresh migrations, cumulative integration, 001–011 to 013 upgrade, isolated restore, audit grants and existing Postman smoke; M11's separate release gates remain blocked | MySQL PASS; prerequisite BLOCKED |

## Implementation and API/schema changes

Migration 013 adds `customer_addresses.deleted_at`, `customer_notifications`, `contact_submissions` and `customer_email_outbox`. New routes are `PATCH /auth/me`, `PATCH`/`DELETE /addresses/:addressId`, `GET /appointments/availability`, `GET /notifications` and `POST /contact`. Existing `POST /bookings/:bookingId/reschedule` was already implemented and remains unchanged. The customer display name is the only editable profile field; email, role and security changes stay in their existing controlled flows.

The availability response is advisory and can become stale before quote or booking creation. Address deletion hides an address from future selection while keeping its row for historical references. Contact acceptance means the submission is stored; it does not claim email was delivered.

## Fixtures, migrations, and rollback/forward-fix

On 15 December 2026 the isolated local MariaDB test database applied all 13 migrations from empty state. The guarded local development migration applied two pending migrations, including 013, and the development-only M03 Postman fixtures were seeded. Back up a database before upgrading; MySQL DDL is not fully transactional. Rolling back 013 deletes new notification/contact/outbox records and removes address deletion markers, so prefer a reviewed forward fix if the data is in use. No production migration was run.

## Decisions, deviations, and remaining risks

The Resend adapter is provisional. The user requested a recommendation; no provider selection, support inbox, verified sender domain, credentials, privacy copy, templates or delivery budget has been approved. `CUSTOMER_EMAIL_DELIVERY_ENABLED` defaults to false and cannot be enabled in tests. The worker and public contact route remain disabled in production. The email provider's short idempotency retention means a long delayed retry after an uncertain outcome can duplicate a message; provider reconciliation and real sandbox evidence remain open.

Existing unrelated working-tree changes in README, package, connection, server and local scripts were preserved. M12 changes were selectively staged and pushed on the feature branch. CI upgrade and restore assertions were updated for migration 013 after two failed runs.

## Postman and manual checks

OpenAPI and the repository Postman collection/environment were updated. The user prefers hand-created requests; see `docs/postman/M12-manual-customer-self-service.md` for the exact folder names, bodies, expected statuses and negative cases. No complete manual M12 Postman result log has been supplied.

The client approved M12 on 15 December 2026 after discussing individual manual requests. No complete request-by-request result log was supplied. Approval does not resolve the blocked provider, manual evidence, or M11 prerequisite gates, and does not authorize production sending, deployment, or merging.

## Next milestone prompt

No next milestone is authorized. After reviewing M12, use the full prompt in `docs/prompts/M13.md` only if the client explicitly requests the next milestone.
