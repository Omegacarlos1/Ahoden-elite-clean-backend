# M11 release hardening, recovery and backend handover

## Status and scope

- **IMPLEMENTED WITH BLOCKED VERIFICATION**, client-approved on 13 December 2026. PRD 7, 8, 12, 13. M10 and M09 remain technically blocked prerequisites despite client acceptance. Approval accepts the handoff; it does not clear release gates or authorize production or frontend work.
- Implemented a bounded eight-month purge for owner report rows and weekly summary outbox rows, plus expired photo download grant cleanup, with transactional audit events. It has a separate nonproduction command. Added an owner-only, metadata-only audit endpoint, M11 Postman role checks, an operations runbook and a frontend/UAT handover.
- Migration 012 allows deletion of expired grants only and adds an expiry index. Existing append-only audit triggers remain intact. Unrelated working-tree edits were preserved.

## Acceptance evidence

| Criterion | Evidence | Result |
| --- | --- | --- |
| Critical SQL regressions | `npm run test:integration`: fresh 12 migrations and 62 tests including auth, payment, booking, photo, reports and retention; final MySQL 8.4 CI 49127471030 passed | Pass on both engines |
| Report retention | Integration test verifies old artifacts removed, recent retained, duplicate run no-op, one audit event | Pass locally |
| Authorization and upload security | Existing integration covers role/ownership, consent, image validation, verified completion and cross-customer access | Local regression pass; external storage pending |
| Fresh and upgrade MySQL migration | MySQL 8.4 CI 49127471030 passed fresh 12 migrations and 011→012 upgrade | Pass in CI |
| Backup restore and integrity | CI 49127471030 restored a logical backup into isolated MySQL 8.4 DB and matched critical counts and ledger sum; encrypted staging-backup/RPO/RTO drill unavailable | CI pass; staging blocked |
| Dependency security | Current `npm audit` found one critical development-tree advisory; `npm audit fix` updated transitive lockfile packages. Follow-up `npm audit --audit-level=high --json` exited 0 with 0 critical/high and ten moderate advisories | High/critical local gate pass; CI pending |
| Staging workload | Recommended workload and targets documented; client confirmed no staging exists. Loopback health/readiness rehearsal is diagnostic only | Staging blocked |
| Postman journey | MySQL 8.4 CI passed M01–M04 21/40, M05 fake 12/20 and M11 5/7 requests/assertions; complete M06–M10 provider/manual flow not run | Automated smoke pass; full UAT blocked |

## Implementation and API/schema changes

`ReportsOutboxWorker.enforceRetention` deletes at most 100 report rows and 100 weekly summary rows per transaction older than eight calendar months. `PrivateFileLifecycle.purgeExpiredGrants` deletes at most 100 actually expired grants per batch. The nonproduction command is `node dist/scripts/database/enforce-retention.js` after `npm run build`. Production scheduling remains off. Migration 012 changes grant deletion behavior only. The owner audit API exposes metadata, not raw before/after payloads. OpenAPI and M11 Postman samples were updated.

## Security review and decisions

Owner-only report and audit routes, auth checks, photo consent/size/content and current grant authorization are present in local regressions. CI now checks that the runtime principal lacks audit update/delete grants. Photo object deletion cannot be safely enabled before B-003 consent/retention policy and storage adapter decision; M06 remains production-disabled. D-016, D-017 and B-010 record lifecycle choices and unresolved release decisions. No unresolved critical/high finding is accepted by this report.

## Migration, recovery, and release

Migration 012 adds an expiry index and a constrained grant-delete trigger; it does not rewrite historical records. Back up before any deployment; perform isolated MySQL 8.4 restore and compare financial/audit counts and hashes as described in `docs/release/M11-operations-handover.md`. Production migration, payment activation, external notifications and deployment were not authorized or performed. The frontend handover and client UAT script are in that document.

## Next prompt

Provide the frontend API handover and list pending client/production release checks; do not begin frontend implementation.
