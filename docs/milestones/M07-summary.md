# M07 working hours reviews and payroll exports

## Status and scope

- Status: **IMPLEMENTED WITH BLOCKED VERIFICATION**; client-approved on 12 December 2026. Approval accepts the milestone handoff, not production policy or launch. PRD §4.4 implementation is production disabled. M06 is a blocked prerequisite because private storage/provider and policy verification remain pending. M05 is also technically blocked. MySQL 8.4 CI runs 48539794538 and 48951816949 passed for M07 and its export fix.
- Branch: `feature/B07-working-hours-reviews-payroll-exports`. Existing unrelated working-tree edits were preserved.
- No salary transfers, wages, tax, statutory deduction, or customer notification was added.

## Acceptance evidence

| Criterion | Evidence | Result |
| --- | --- | --- |
| Approved pairs, overnight, rounding, missing checkout, rejected/pending, overlap | `tests/unit/payroll-hours.test.ts`; pure interval calculation; integration exercises real schema | Local pass |
| Corrections and provenance | Append-only `attendance_hour_corrections`, event/correction IDs in each row; real SQL test verifies original event unchanged and transactional audit | Local pass |
| Manager review and exports | Manager/owner routes; CSV/XLSX downloads and append-only export ledger with actor, filters, hash, time; real SQL test checks export/audit | Local pass |
| Permissions | Authentication and manager/owner authorization on every M07 route; integration rejects customer review, correction and export | Local pass; cleaner denial follows same shared role guard, with Postman negative sample |
| Spreadsheet injection | CSV leading formula characters are prefixed and quoted; XLSX values are literal inline strings or numbers without formula elements | Unit pass |
| Determinism | Stable ordering and SHA-256 input hash; unit test repeats calculation for identical input | Local pass |
| MySQL 8.4 and prerequisite | GitHub Actions run 48539794538 passed; M06 external provider remains blocked | CI pass; prerequisite blocked |

## Implementation and API/schema changes

- Migration 007 adds append-only correction and export ledger tables with update/delete triggers. The existing audit writer commits corrections and export metadata in the same transaction as the corresponding record.
- `GET /api/v1/attendance/reviews` returns all candidate intervals, approved minutes or zero, exclusion status, event/correction provenance, business timezone and input hash. An interval belongs to the date of its start in Africa/Accra. The date range is inclusive and limited to 31 days.
- `POST /api/v1/attendance/:eventId/hour-corrections` records one manager/owner correction with a reason. Existing `POST /api/v1/attendance/:eventId/review` handles pending offline event approval/rejection and is already audited.
- `GET /api/v1/payroll/hours/export` supports CSV and XLSX, date/cleaner filters, visible excluded rows and `X-Export-Id`. Export values include UTC timestamps and integer approved minutes. No payment status or wage rules are inferred.
- OpenAPI, secret-free Postman M07 manual samples and environment placeholders were added. `docs/prompts/M08.md` was restored from the M08 section of `docs/backend-milestones.md`, because the requested prompt file was absent.

## Fixtures, migration and release notes

- Test reset validates the named test database, applies seven migrations and seeds deterministic fixtures. The M07 integration case adds labelled manager/customer users and uses an M06 attendance event for correction. No production migration ran.
- Back up before any future production migration. Migration 007 `down` removes correction/export history and is unsuitable as an automatic production rollback; use a reviewed forward fix.
- D-012 records a nonproduction exact-minute policy: approved event time or reviewed correction, 24-hour anomaly cap, and both overlapping intervals excluded. B-003 and B-004 still require owner decisions on attendance and export policy. Production M07 routes return 503.
- M07 Postman folder is fixture-bound and has not been executed automatically. The existing M01–M04 smoke folder ran; the counts are in the test report.

## Next milestone prompt

The complete M08 prompt is in `docs/prompts/M08.md` and reproduced in the final handoff. Do not start M08 without a new instruction.
