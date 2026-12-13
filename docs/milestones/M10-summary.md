# M10 owner reports, notifications and realtime

## Status and scope

- **IMPLEMENTED WITH BLOCKED VERIFICATION** on `feature/B10-owner-reports-notifications-realtime`; client-approved on 13 December 2026. PRD §§4.8, 5 and 6. Acceptance does not verify prerequisite or production gates.
- M09 remains `IMPLEMENTED WITH BLOCKED VERIFICATION`, so the technical prerequisite is open. Owner approval of M09 authorized starting M10 but did not verify it.
- Existing unrelated local edits in README, decisions, package, connection, server, scripts, tests and `.vscode` were preserved.

## Acceptance evidence

| Criterion | Evidence | Result |
| --- | --- | --- |
| Owner financial KPIs reconcile to ledger | `ReportsService.ownerDashboard` sums `payment.settled` and `refund.completed`; M10 SQL test asserts 1000 gross, 250 refund, 750 net at cutoff | Passed MariaDB |
| Limited manager view | Manager route emits booking/payment status counts only; owner routes reject manager and cleaner | Passed MariaDB |
| Filters and paginated export | Owner booking JSON rows filter by period, payment status, service and active cleaner assignment; page bounded to 100 | Implemented; date/pagination smoke passed |
| Weekly summaries, PDF and outbox | Worker queues prior completed week once, produces PDF bytes, processes outbox with retry/backoff/dead status; owner may inspect status without payload | Passed local adapter checks; external provider pending |
| Transactional committed events | Payment history and owner outbox row insert in one transaction; worker reads committed rows | M05 regression passed |
| Socket.IO isolation/revocation | `socket.io-client` verifies owner delivery, manager isolation, expired token rejection, disabled user and role change/reconnect | Passed MariaDB |
| Failed delivery leaves booking confirmed | Adapter failure changes only outbox status; M10 SQL test checks the confirmed booking after failure | Passed MariaDB |

## Implementation and API/schema changes

- Migration 011 adds `report_requests` with private PDF bytes and `delivery_outbox` with unique event keys, retry count, due time and dead-letter status.
- `GET /owner/dashboard`, `/manager/operations`, `/owner/exports/bookings`, `POST /owner/reports`, owner report status/download and `/owner/outbox` live under `/api/v1` in local/test only.
- Owner KPIs use Africa/Accra calendar dates and payment ledger events. Discounts are reported separately and are not subtracted twice from cash receipts. Money is integer GHS minor units.
- The worker uses a local no-op notification adapter. Production report routes and worker are disabled until B-004, B-005 and B-009 are approved. No real customer delivery occurred.
- Socket.IO accepts short-lived access tokens through `auth.token`, assigns per-user owner rooms on the server, validates current DB role/status at connect and before publish, and disconnects revoked sockets. Clients reload REST data after reconnect.

## Fixtures, migrations and rollback/forward-fix

- Guarded `ahoden_elite_clean_test` reset applied eleven migrations. M10 test data creates labelled local owner, manager, cleaner, customer, quote, booking and ledger rows.
- Back up and verify before any non-test migration. No historical backfill is needed. Migration 011 rollback drops report and outbox data; deployed environments require a reviewed forward fix instead of deleting history.

## Decisions, deviations and remaining risks

- D-015 records client approval for manager status counts only, owner-only in-app weekly summaries/monthly PDFs, the current PDF fields and booking-export columns, and eight-month retention for both generated PDFs and weekly summaries. Retention enforcement is a pending M11 lifecycle task; production M10 routes remain disabled. The external notification provider is deliberately undecided and delivery remains disabled.
- Delivery retries require adapter-level idempotency keyed by outbox ID; a crash after provider acceptance can produce another attempt. No external adapter has been chosen or tested. Monthly PDF is generated on explicit owner request; automatic monthly scheduling remains unimplemented.
- GitHub Actions runs 49028133993, 49028987238 and 49029435587 passed lint, typecheck, build, unit, API, fresh migration, integration and Postman smoke on MySQL 8.4. No external provider evidence exists. Production M10 behavior remains disabled.
- M10 commits `9cbdbc0` and `736da0d` were pushed to the feature branch using selective staging to exclude pre-existing unrelated user edits. The remaining working-tree edits were preserved.
- The existing M01–M04 Postman smoke passed on a clean guarded test database (21 requests, 40 assertions). The M10 folder passed separately using temporary test-only signed role tokens (8 requests, 12 assertions). This is local fixture automation, not client manual testing. An earlier M04 run against a stale development database failed during booking setup.
- A client Postman screenshot showed a 500 for `POST /owner/reports` on the local development database. A verified local backup was taken and missing migration 011 was applied (exit 0); both M10 tables were confirmed. The client has not supplied a successful manual retry response or complete M10 result log.

## Next milestone prompt

The complete M11 prompt is in `docs/prompts/M11.md` and included in the handoff. Do not begin M11 without a new instruction.
# M11 Release hardening recovery and backend handover

Effort: 5â€“8 developer days. Status: NOT STARTED. PRD mapping: 7, 8, 12, 13.

Deliverables: Run the complete API journey and regressions; review authorization, upload security, dependency vulnerabilities and migrations. Load-test critical paths using a documented staging workload and agreed latency/error targets. Produce staging deployment, TLS/secrets configuration, backup/restore drill, health/monitoring, incident/runbook and rollback or forward-fix procedures. Complete data-retention jobs, private-file lifecycle and audit access controls. Prepare frontend API handover and client UAT scripts.

Acceptance and verification: Fresh setup and upgrade migrations pass on production-equivalent MySQL. Demonstrate isolated backup restore and data integrity. No unresolved critical/high security findings without explicit recorded risk acceptance. Critical API journeys and Postman smoke suite pass; sandbox evidence and remaining production checks are recorded separately. Backend-ready does not mean full website accepted. Live payments/deployment require their specific authorization and client release gates.

Postman samples:
- GET /health; role: none; expected 200.
- GET /ready; role: none; expected 200.
- GET /api/v1/owner/dashboard?from={{from}}&to={{to}}; role: owner; expected 200.

Codex prompt:

Read AGENTS.md, docs/PRD.docx, docs/backend-milestones.md and previous milestone reports. Inspect the repository and verify prerequisite milestones; do not overwrite unrelated work. Implement only this milestone in a modular Node.js/Express/TypeScript/MySQL backend. Follow the PRD, server-side permissions, transactional audit and real-database testing rules. Use local/test adapters when external setup is pending and record those limits. Run applicable lint, typecheck, build, Mocha unit/API/MySQL integration tests and prerequisite regressions; fix failures. Update OpenAPI and the Postman collection with positive and negative cases, fixtures and expected responses. Execute available Postman smoke tests and distinguish them from manual samples. Write docs/milestones/M11-summary.md and M11-test-report.md with commands, actual counts, failures, skipped/blocked checks, migration notes and acceptance evidence. Never invent passing tests. Finish with a concise milestone summary and the complete next-milestone prompt; do not implement the next milestone without a new instruction.

Active milestone: M11 Release hardening recovery and backend handover.
Prerequisite: M10 technically verified, or explicitly record prerequisite blockers.
Deliver: Run the complete API journey and regressions; review authorization, upload security, dependency vulnerabilities and migrations. Load-test critical paths using a documented staging workload and agreed latency/error targets. Produce staging deployment, TLS/secrets configuration, backup/restore drill, health/monitoring, incident/runbook and rollback or forward-fix procedures. Complete data-retention jobs, private-file lifecycle and audit access controls. Prepare frontend API handover and client UAT scripts.
Acceptance and tests: Fresh setup and upgrade migrations pass on production-equivalent MySQL. Demonstrate isolated backup restore and data integrity. No unresolved critical/high security findings without explicit recorded risk acceptance. Critical API journeys and Postman smoke suite pass; sandbox evidence and remaining production checks are recorded separately. Backend-ready does not mean full website accepted. Live payments/deployment require their specific authorization and client release gates.
Next prompt: provide the frontend API handover and list pending client/production release checks; do not begin frontend implementation.
