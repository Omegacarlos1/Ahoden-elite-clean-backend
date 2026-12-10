# M06 implementation summary

## Status and scope

- Status: **IMPLEMENTED WITH BLOCKED VERIFICATION**. Local MariaDB and MySQL 8.4 GitHub Actions run 47887092885 passed; M05 prerequisite and external storage/policy gates remain blocked. The user approved M06 on 10 December 2026 after manual Postman testing; this is not production authorization.
- Branch: `feature/B06-cleaner-attendance-checklists-photo-evidence`.
- PRD: 4.3 staff GPS attendance and job proof; 4.9 privacy, access control and photo consent.
- Prerequisite: M05 remains **IMPLEMENTED WITH BLOCKED VERIFICATION**. Its deferred Paystack sandbox scenarios are a recorded prerequisite blocker, although the M05 local fake, MariaDB and prior MySQL 8.4 checks passed.
- Production gates: B-003 GPS/offline/consent retention policy and B-005 private storage provider remain unapproved. All M06 routes return 503 in production. No customer notification, live funds or production migration was performed.

## Acceptance evidence

| Criterion | Implementation and evidence | Result |
| --- | --- | --- |
| Assigned-job visibility and ownership | `GET /api/v1/cleaner/jobs` selects only active cleaner assignments, caps results at 100 and exposes bounded operational fields. Job-specific attendance and photos independently recheck assignment. | Local implementation and MySQL CI passed; production blocked |
| Server-owned attendance time and immutable originals | Check-in/out stores server receipt time, sequence, coordinates and accuracy in `attendance_events`. Database triggers reject UPDATE/DELETE. The client may provide `capturedAt` only as offline metadata. | MariaDB integration passed |
| Geofence, accuracy and sequence | Manager/owner sets a one-time audited job geofence. Development policy rejects accuracy over 50 m, remote positions, wrong cleaner, duplicate/concurrent check-in and checkout without check-in. | MariaDB integration passed |
| Offline review and clock manipulation | Captures outside 24 hours or over 1 minute in the future fail. Accepted offline captures remain pending until one append-only manager/owner review; out-of-order checkout capture fails. | MariaDB integration passed |
| Photo consent and content | Booking customer records append-only consent or withdrawal. Current consent is rechecked at intent, upload and completion. Private local database adapter accepts JPEG/PNG with structural checks, exact size, SHA-256, 5 MB cap, 20 intents/job and 15-minute intent expiry. Stored content is never returned in ordinary job JSON. | Local adapter and MariaDB tests passed; external provider blocked |
| Verified private access | Unverified photo completion fails. Only verified photos get 60-second authenticated download grants; both grant creation and download enforce current ownership/assignment. Cross-customer access and photo-ID tampering are rejected. EXIF is neither read nor trusted. | MariaDB integration passed |
| Service checklist and completion | Owner creates append-only service checklist versions; first job submission snapshots a version. Completion requires each active cleaner’s approved check-in/out and checklist plus verified before/after photos, or an explicit audited manager/owner exception. | MariaDB integration passed |

## Implementation and API/schema changes

- Migration `202612070006_attendance_evidence.ts` adds job geofences, attendance events/reviews, consent, photo intents and private local objects, download grants, checklist versions/snapshots/submissions and evidence exceptions. Append-only tables have database UPDATE/DELETE triggers. The migration was applied to local development and fresh guarded test databases; it has not been applied to production.
- `src/modules/attendance` owns attendance, evidence, image validation and the replaceable local photo storage adapter. Routes use Zod allowlists, role checks and transactional audit. `BookingsService` enforces the completion gate before changing job and booking state.
- OpenAPI and the secret-free Postman collection/environment describe positive and negative cases. `docs/postman/M06-samples.md` explains the manual fixture. The generated 631-byte JPEG and 120-byte PNG in `tests/fixtures` are labelled test content.
- The existing photo URL logging path was redacted, and oversize raw uploads now return a safe 413 envelope.

## Decisions, migration and remaining limits

- D-011 records **development-only** thresholds, storage and review choices. Exact live thresholds, consent/retention policy, media moderation, storage credentials and backup/erasure procedures require client and provider decisions. Structural image validation verifies format structure and bounded dimensions; it does not classify image subject matter or prove authenticity. GPS and client capture metadata remain evidence, not fraud-proof.
- The local database photo adapter is intentionally disabled in production. A production private object-store adapter, signed provider upload verification, retention/deletion process and provider-specific tests remain external dependencies.
- Back up data before any future production migration. Do not edit applied migration 006. Its `down` function removes M06 tables and data and is unsuitable as an automatic production rollback; use a reviewed forward fix after deployment.
- Existing unrelated uncommitted edits in README, decisions, package, database connection, server and local scripts were preserved. No secrets were added to exports.

## Next milestone

Do not start M07 until instructed. The complete prompt is in `docs/prompts/M07.md` and reproduced in the final handoff.
