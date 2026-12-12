# M09 test report

## Status and environment

- **IMPLEMENTED WITH BLOCKED VERIFICATION**. Local Windows PowerShell, Node v24.19.0, npm 11.17.0, guarded XAMPP MariaDB test database `ahoden_elite_clean_test`. GitHub Actions run 48968014935 passed on MySQL 8.4.

## Verification

| Exact command | Exit | Pass/fail/skip | Environment |
| --- | ---: | --- | --- |
| `npm run lint` | 0 | 0 errors | Local |
| `npm run typecheck` | 0 | Strict TypeScript pass | Local |
| `npm run build` | 0 | Build pass | Local |
| `npm run test:unit` | 0 | 38 pass, 0 fail, 0 skip | Local |
| `npm run test:api` | 0 | 12 pass, 0 fail, 0 skip | Local |
| `npm run test:integration` | 0 | 57 pass, 0 fail, 0 skip; ten fresh migrations; M02–M08 regressions | XAMPP MariaDB |
| `postman collection lint postman/collections/ahoden-backend` | 0 | 74 scanned, 0 errors/warnings | Local CLI |
| `postman collection lint postman/Ahoden_Backend.postman_collection.json` | 0 | 0 scanned; this CLI does not validate the v2.1 export | Local CLI |
| `postman environment lint postman/Ahoden_Local.environment.json --fail-severity warning` | 0 | 1 scanned, 0 errors/warnings | Local CLI |
| `postman spec lint openapi/openapi.yaml` | 0 | No local issues; remote governance fetch unavailable | Local CLI |
| `npm run test:postman -- --env-var baseUrl=http://127.0.0.1:3004 --no-report-events` | 0 | 21 requests, 40 assertions, 0 failures; M01–M04 folders only | Local API + MariaDB |
| M09 Postman manual folder | Incomplete | User shared partial job-state, availability and assignment responses; no complete request-by-request result log or counts | Manual |
| `gh run watch 48968014935 --exit-status` | 0 | `backend-ci` verify job passed: lint, typecheck, build, unit, API, ten migrations, integration and existing Postman smoke | Ubuntu + MySQL 8.4 |

## Failures fixed and blocked checks

- Initial typecheck found missing import and exact optional property/Knex overload errors; fixed. Initial lint found three unsafe `any` assignments; fixed. Final commands above passed.
- Initial local server start on port 3001 failed with `EADDRINUSE` (exit 1); the test server started on port 3004, and the Postman smoke run passed. The server was stopped afterward.
- M08 prerequisite remains technically blocked by M07 and unresolved policy/provider gates. Production stock policy, external notification delivery and the full manual M09 Postman flow remain unverified. The user approved the M09 handoff on 12 December 2026; this is separate from technical verification.

## Fixtures, migrations and limits

- Integration tests use a guarded real MariaDB database with deterministic fixture reset. They verify one-winner concurrent stock use and equipment assignment, invalid/foreign requests, idempotent retry, transaction rollback, append-only correction, low-stock resolution, unusual-use deduplication and service/bedroom/unit grouping.
- MySQL 8.4 compatibility was verified separately in GitHub Actions. No external provider or live customer was used. Production routes are disabled.
