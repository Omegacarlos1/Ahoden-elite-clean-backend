# M11 release hardening, recovery and backend handover

## Status and scope

- **IMPLEMENTED WITH BLOCKED VERIFICATION**, 13 December 2026. PRD 7, 8, 12, 13. M10 and M09 remain technically blocked prerequisites despite client acceptance.
- Implemented a bounded eight-month purge for owner report rows and weekly summary outbox rows, plus expired photo download grant cleanup, with transactional audit events. It has a separate nonproduction command. Added an owner-only, metadata-only audit endpoint, M11 Postman role checks, an operations runbook and a frontend/UAT handover.
- Migration 012 allows deletion of expired grants only and adds an expiry index. Existing append-only audit triggers remain intact. Unrelated working-tree edits were preserved.

## Acceptance evidence

| Criterion | Evidence | Result |
| --- | --- | --- |
| Critical SQL regressions | `npm run test:integration`: fresh 12 migrations and 62 tests including auth, payment, booking, photo, reports and retention | Pass on local MariaDB; current MySQL 8.4 head pending |
| Report retention | Integration test verifies old artifacts removed, recent retained, duplicate run no-op, one audit event | Pass locally |
| Authorization and upload security | Existing integration covers role/ownership, consent, image validation, verified completion and cross-customer access | Local regression pass; external storage pending |
| Fresh and upgrade MySQL migration | MySQL 8.4 CI run 49127102710 passed fresh 12 migrations and 011→012 upgrade; workflow failed later on a Postman binary path and awaits rerun | MySQL gate passed; overall CI pending |
| Backup restore and integrity | Isolated restore procedure documented; no M11 drill executed | Blocked |
| Dependency security | Current `npm audit` found one critical development-tree advisory; `npm audit fix` updated transitive lockfile packages. Follow-up `npm audit --audit-level=high --json` exited 0 with 0 critical/high and ten moderate advisories | High/critical local gate pass; CI pending |
| Staging workload | Recommended workload and targets documented; client confirmed no staging exists. Loopback health/readiness rehearsal is diagnostic only | Staging blocked |
| Postman journey | Local M01–M04 automated suite passed 21 requests and 40 assertions; complete M01–M10 manual/provider flow not run | Partial |

## Implementation and API/schema changes

`ReportsOutboxWorker.enforceRetention` deletes at most 100 report rows and 100 weekly summary rows per transaction older than eight calendar months. `PrivateFileLifecycle.purgeExpiredGrants` deletes at most 100 actually expired grants per batch. The nonproduction command is `node dist/scripts/database/enforce-retention.js` after `npm run build`. Production scheduling remains off. Migration 012 changes grant deletion behavior only. The owner audit API exposes metadata, not raw before/after payloads. OpenAPI and M11 Postman samples were updated.

## Security review and decisions

Owner-only report and audit routes, auth checks, photo consent/size/content and current grant authorization are present in local regressions. CI now checks that the runtime principal lacks audit update/delete grants. Photo object deletion cannot be safely enabled before B-003 consent/retention policy and storage adapter decision; M06 remains production-disabled. D-016, D-017 and B-010 record lifecycle choices and unresolved release decisions. No unresolved critical/high finding is accepted by this report.

## Migration, recovery, and release

Migration 012 adds an expiry index and a constrained grant-delete trigger; it does not rewrite historical records. Back up before any deployment; perform isolated MySQL 8.4 restore and compare financial/audit counts and hashes as described in `docs/release/M11-operations-handover.md`. Production migration, payment activation, external notifications and deployment were not authorized or performed. The frontend handover and client UAT script are in that document.

## Next prompt

Provide the frontend API handover and list pending client/production release checks; do not begin frontend implementation.
