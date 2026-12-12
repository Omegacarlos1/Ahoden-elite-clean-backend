# M07 test report

## Status and environment

- Status: **IMPLEMENTED WITH BLOCKED VERIFICATION**. Date: 10 December 2026, client timezone Africa/Lagos.
- Local Windows PowerShell, Node.js 24.19.0, npm 11.17.0, XAMPP MariaDB 10.4.32; guarded `ahoden_elite_clean_test` database. GitHub Actions run 48539794538 separately verified the committed M07 code on MySQL 8.4.

## Verification

| Exact command | Exit | Result | Environment |
| --- | ---: | --- | --- |
| `npm run lint` | 0 | 0 errors/warnings after fixes | Local |
| `npm run typecheck` | 0 | Strict TypeScript pass | Local |
| `npm run build` | 0 | Build pass | Local |
| `npm run test:unit` | 0 | 38 pass, 0 fail, 0 skip; four new M07 cases | Node/local |
| `npm run test:api` | 0 | 12 pass, 0 fail, 0 skip; existing API regressions | Supertest/local |
| `npm run test:integration` | 0 | 49 pass, 0 fail, 0 skip; fresh seven-migration schema, M07 SQL/permission/correction cases and M02–M06 regressions | MariaDB 10.4.32 |
| `postman spec lint openapi/openapi.yaml` | 0 | No local issues after YAML fix; remote governance fetch unavailable | Postman CLI/local |
| `postman collection lint postman/Ahoden_Backend.postman_collection.json` | 0 | No issues | Postman CLI/local |
| `postman environment lint postman/Ahoden_Local.environment.json --fail-severity warning` | 0 | No issues | Postman CLI/local |
| `npm run test:postman -- --env-var baseUrl=http://127.0.0.1:3004 --no-report-events` | 0 | 21 requests, 40 assertions, 0 failures; M01–M04 smoke only | Compiled API and test MariaDB |
| M07 Postman manual folder | not run | Fixture-bound samples only; no execution claim | Manual |
| GitHub Actions `backend-ci` run 48539794538 | 0 | `verify` job passed including MySQL 8.4 migrations, integration and existing Postman smoke; CI test counts not fetched | Ubuntu + MySQL 8.4 |

## Failures and fixes

- Initial TypeScript strict errors for an unused actor and optional `cleanerId` were fixed. A later integration test type error in a Knex query was fixed before rerunning the suite.
- Initial lint reported two unused Chai expression errors in the M07 integration test; rewritten assertions passed lint.
- Initial OpenAPI lint reported a YAML inline map error for an unquoted comma; quoted description passed local lint.
- One M07 integration run stopped at the TypeScript error before tests; a full subsequent run passed all 49 cases. No assertion was weakened.

## Limits and migration

- Local calculation tests cover overnight intervals, missing checkout, unresolved review, overlap, corrections, deterministic repeat and whole-minute floor. Real DB integration covers migration, authenticated export and audit, correction/audit and original-event preservation. MySQL 8.4 CI passed. The complete M07 manual Postman fixture flow remains open.
- Test reset was restricted to the guarded test database. No production database or external provider was touched. Migration 007 is versioned and append-only; rollback would destroy M07 history and requires a backup and reviewed forward fix after deployment.
- M06 provider/policy verification and B-003/B-004 business decisions remain blocked. Production M07 routes are disabled; therefore no live payroll export is authorized.

## 12 December 2026 manual export follow-up

- A manual Postman request with a syntactically valid but nonexistent `cleanerId` returned 500. The development database rejected the export ledger's cleaner foreign key. The service now checks that the filter refers to an existing user and returns `404 CLEANER_NOT_FOUND` before any export record is inserted.
- The regression case checks `404` for an unknown ID and `200` for a valid cleaner filter. After the fix: `npm run lint` exit 0, `npm run typecheck` exit 0, `npm run test:integration` exit 0 with 49 pass/0 fail/0 skip, Postman collection lint exit 0, and local OpenAPI lint exit 0. MySQL 8.4 GitHub Actions run 48951816949 passed on follow-up commit `4a71085`.
- The user approved M07 on 12 December 2026. No complete manual Postman request-by-request result log or pass/fail count was supplied; the manual folder remains uncounted. Client approval does not clear the M06 provider prerequisite or authorize production policy, activation, deployment, or M08 work.
