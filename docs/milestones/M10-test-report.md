# M10 test report

## Status and environment

- **IMPLEMENTED WITH BLOCKED VERIFICATION**; client-approved on 13 December 2026. Windows PowerShell; Node v24.19.0; local XAMPP MariaDB `ahoden_elite_clean_test`. M09 prerequisite remains blocked. MySQL 8.4 CI passed separately.

## Verification

| Exact command | Exit | Pass/fail/skip | Environment |
| --- | ---: | --- | --- |
| `npm run lint` | 0 | 0 errors | Local |
| `npm run typecheck` | 0 | Strict TypeScript pass | Local |
| `npm run build` | 0 | Build pass | Local |
| `npm run test:unit` | 0 | 38 pass, 0 fail, 0 skip | Local |
| `npm run test:api` | 0 | 12 pass, 0 fail, 0 skip | Local |
| `npm run test:integration` | 0 | 61 pass, 0 fail, 0 skip; 11 fresh migrations and M02–M09 regressions | XAMPP MariaDB |
| `npm run test:realtime` | 0 | 4 pass, 0 fail, 0 skip; socket.io-client and SQL | XAMPP MariaDB |
| `postman collection lint postman/collections/ahoden-backend` | 0 | 74 scanned, 0 issues; CLI does not inspect the v2.1 export | Local CLI |
| `postman environment lint postman/Ahoden_Local.environment.json --fail-severity warning` | 0 | 1 scanned, 0 issues | Local CLI |
| `postman spec lint openapi/openapi.yaml` | 0 after fix | No local issues; remote governance unavailable | Local CLI |
| `npm run test:postman -- --env-var baseUrl=http://127.0.0.1:3004 --no-report-events` | 0 after guarded reset | 21 requests, 40 assertions, 0 failures; M01–M04 folders; M10 manual folder excluded | Local test API + MariaDB |
| `node .m10-postman-local.mjs` (temporary fixture harness, then removed) | 0 | M10 folder: 8 requests, 12 assertions, 0 failures; temporary test-only signed role tokens | Local test API + MariaDB |
| M10 client manual Postman run | Not supplied | No client request-by-request result log | Manual |
| `npm audit --omit=dev --json` | 0 | 0 production dependency advisories | npm advisory service |
| `npm audit --json` | 1 | 11 moderate, 1 critical in development dependency tree (`cross-spawn` critical) | npm advisory service |
| `gh run watch 49028133993 --exit-status` | 0 | `backend-ci` verify job passed lint, typecheck, build, unit, API, fresh migration, integration and Postman smoke | Ubuntu + MySQL 8.4 |
| `gh run watch 49028987238 --exit-status` | 0 | Current M10 code head: same verify job passed, including the weekly-summary endpoint integration test | Ubuntu + MySQL 8.4 |
| `gh run watch 49029435587 --exit-status` | 0 | Final pushed M10 documentation head: verify job passed | Ubuntu + MySQL 8.4 |
| `npm run db:migrate` | 0 | Local development backup taken first; migration batch 10 applied one pending migration (011); report and outbox tables confirmed | XAMPP MariaDB development database |
| External notification provider | Blocked | Client chose to keep provider undecided and production delivery disabled | External |

## Failures fixed and blocked checks

- The first full integration run had 56 pass and 1 fail: a second partial refund shared an outbox key with an earlier refund on the same payment attempt. The key now uses the immutable payment history ID. The final cumulative run passed 61/61.
- The first isolated M10 run needed a booking fixture; the final test creates its own labelled booking. Outbox retry tests also selected the intended event explicitly and processed enough rows to cover shared test fixtures.
- OpenAPI lint initially found an unquoted comma-separated YAML description; corrected, then lint passed.
- Local API port 3001 was occupied; the Postman smoke server ran on 3004. An initial run against a stale development database failed in M04 fixture setup. After `npm run db:test:reset` (guarded test database) and a test-mode server start, M01–M04 smoke passed with 21 requests and 40 assertions. A separate temporary test-only token harness ran the M10 folder with 8 requests and 12 assertions; the harness and token file were removed. No client manual result is claimed.
- Manager status-count fields, owner-only in-app report access, current PDF fields and export columns, and eight-month retention were approved on 12 December 2026. Retention enforcement, external provider selection and the M09 prerequisite remain blocked. An escalated advisory lookup confirmed 0 production advisories and 12 development-tree advisories, including critical `cross-spawn`; dependency review and remediation belong to the M11 release hardening gate.
- M10 commits `9cbdbc0`, `736da0d` and `5dd0f7c` were pushed with selective staging, excluding pre-existing unrelated edits. MySQL 8.4 CI runs 49028133993, 49028987238 and 49029435587 passed.
- The client approved the M10 handoff on 13 December 2026. A manual PDF request screenshot showed 500 before migration 011 existed in the development database. After a verified backup and migration, both M10 tables existed; a successful client retry was not supplied. This does not change the technical status.

## Fixtures, migrations and limits

- Tests use guarded real MariaDB reset with deterministic fixtures; no production database was modified. Unit and API checks are distinct from SQL, external notification and MySQL 8.4 checks.
- PDF bytes are stored privately in `MEDIUMBLOB` and downloaded through owner authentication. Report and delivery retry states are persisted; local no-op adapter sends no external messages.
- Socket.IO tests use `socket.io-client`, not plain WebSocket. REST remains the authoritative snapshot after reconnect.
