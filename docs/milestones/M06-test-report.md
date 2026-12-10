# M06 test report

## Status and environment

- Status: **IMPLEMENTED WITH BLOCKED VERIFICATION**. The user approved M06 on 10 December 2026 after manual Postman testing; production launch is not implied.
- Date: 7 December 2026, client timezone Africa/Lagos.
- Runtime: Node.js 24.19.0; npm 11.17.0; Windows PowerShell; local XAMPP MariaDB 10.4.32. Test database: guarded `ahoden_elite_clean_test`; development migration: guarded local development database.
- Production-equivalent MySQL 8.4 CI for M06: GitHub Actions `backend-ci` run 47887092885 on commit `94bb252` completed successfully. Its `verify` job passed `npm ci`, lint, typecheck, build, unit, API, guarded migration/reset, integration and local Postman smoke steps. The workflow result does not verify external storage or live policy.

## Verification

| Exact command | Exit | Actual result | Environment |
| --- | ---: | --- | --- |
| `npm run lint` | 0 | 0 reported errors/warnings after M06 code and tests | Local |
| `npm run typecheck` | 0 | Strict TypeScript check passed | Local |
| `npm run build` | 0 | Clean TypeScript build passed as a separate final command and within test scripts | Local |
| `npm run test:unit` | 0 | 34 pass, 0 fail, 0 skip; includes JPEG/PNG validation tests | Node/local |
| `npm run test:api` | 0 | 12 pass, 0 fail, 0 skip; existing API regressions | Supertest/local |
| `npm run test:integration` | 0 | 47 pass, 0 fail, 0 skip; fresh 6-migration schema; includes four M06 workflow cases and M02-M05 regressions | Real MariaDB 10.4.32 |
| `npm run db:migrate` | 0 | Migration batch 6 applied one migration to guarded development database | Real MariaDB 10.4.32 |
| `postman spec lint openapi/openapi.yaml` | 0 | No local issues; remote governance fetch unavailable | Local Postman CLI |
| `postman collection lint postman/Ahoden_Backend.postman_collection.json` | 0 | No local issues | Local Postman CLI |
| `postman environment lint postman/Ahoden_Local.environment.json --fail-severity warning` | 0 | No local issues | Local Postman CLI |
| `npm run test:postman -- --env-var baseUrl=http://127.0.0.1:3004 --no-report-events` | 0 | 21 requests, 40 assertions, 0 failures | Compiled API + isolated test MariaDB |
| `npm run test:postman:m05 -- --env-var baseUrl=http://127.0.0.1:3004 --no-report-events` | 0 | 12 requests, 20 assertions, 0 failures after guarded test reset and explicit local fake provider | Compiled API + isolated test MariaDB + fake provider |
| M06 Postman manual folder | user reported testing | User approved M06 on 10 December 2026 after manual Postman testing. Screenshots in the conversation show individual 201 responses and diagnostic 400/409 responses, but no complete request-by-request result log or pass/fail count was supplied. This is user-reported manual evidence, separate from automated smoke checks. | User's Postman environment |
| GitHub Actions `backend-ci` run 47887092885 | 0 | All `verify` steps passed, including MySQL 8.4 migration and integration. Exact CI test counts were not fetched; local counts are reported above. | Ubuntu + MySQL 8.4 |
| External private storage provider | not run | Verification blocked by unselected provider and credentials | External |

## M06 acceptance cases exercised

The MariaDB integration cases cover wrong cleaner, distant coordinates, low accuracy, duplicate and concurrent check-ins, checkout before check-in, append-only attendance trigger, manipulated/future/old/offline capture times, one-time manager review, missing consent, consent withdrawal before upload, oversized and invalid bytes, upload quota, tampered photo ID, unverified completion, cross-customer grant, private download, checklist completeness and positive completion with approved attendance and verified before/after photos. A prior M04 completion regression now asserts 409 without evidence and uses a separately audited development exception before successful completion. Unit tests reject misleading JPEG markers, truncated JPEG, wrong MIME and corrupted PNG CRC. EXIF is not used in any decision.

## Failures, fixes and blocked checks

- Initial M06 typecheck/lint failures were fixed by explicit row types and strict optional-body conversion.
- Existing M04 transition test failed at completion after the new gate; it was updated to assert the missing-evidence conflict and exercise an audited exception. This preserved the state-transition assertion.
- A positive completion case exposed same-second attendance ordering. Migration 006 now persists a unique cleaner/job sequence; completion reads that sequence.
- Initial M06 photo tests lacked cleaner availability; labelled fixture windows were added. The owner checklist test initially used a disabled fixture owner; an active test owner was added.
- The first development Postman M01-M04 run failed because its existing fixed capacity slot was exhausted. It passed on a fresh guarded test database. The first M05 Postman run used the environment's non-fake provider and failed three assertions; after a guarded reset and explicit fake provider, all 12 requests and 20 assertions passed. Neither initial failure was hidden or counted as a pass.
- One parallel invocation of unit/API scripts caused an `EPERM` race while both cleaned `dist`; sequential rerun passed. Scripts that clean/build must not run concurrently.
- MySQL 8.4 CI passed. External private storage verification, retention/erasure, M05 prerequisite verification and production policy sign-off remain blocked. Local database photo storage does not prove provider behavior.

## Fixtures, migration and Postman

- `npm run test:integration` validates and resets only the guarded test database, applies all six migrations and seeds deterministic fixtures. The M06 integration cases create explicitly labelled paid-job and role fixtures. Never run reset against a non-test database.
- Postman M06 examples are manually fixture-bound. `docs/postman/M06-samples.md` lists setup and request order. The environment export contains only empty role-token placeholders and nonsecret image hashes. No real customer message was sent.
- Migration 006 was locally applied. No production migration or rollback was performed. Back up before applying to any deployed database; use a reviewed forward fix if issues arise after deployment.

## Next milestone prompt

The complete M07 prompt is in `docs/prompts/M07.md`. M07 was not started.
