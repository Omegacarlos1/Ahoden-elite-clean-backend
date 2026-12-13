# M11 test report

## Status and environment

**IMPLEMENTED WITH BLOCKED VERIFICATION**. Windows PowerShell, Node v24.19.0, local XAMPP MariaDB 10.4.32 test database; GitHub Actions Ubuntu with production-equivalent MySQL 8.4. This report distinguishes local/fake fixtures from external provider and staging evidence.

## Verification

| Command | Exit | Actual result | Environment |
| --- | ---: | --- | --- |
| `npm run lint` | 0 | No lint errors before final docs/sample additions | Local |
| `npm run typecheck` | 0 after fix | Strict TypeScript pass | Local |
| `npm run build` | 0 after fix | Build pass | Local |
| `npm run test:unit` | 0 after timeout adjustment | 38 pass, 0 fail; two earlier runs had 37 pass, 1 startup timeout | Local |
| `npm run test:api` | 0 | 12 pass, 0 fail | Local |
| `npm run test:integration` | 0 | 62 pass, 0 fail; guarded reset applied 12 fresh migrations, including grant lifecycle and owner audit API checks | XAMPP MariaDB |
| `npm audit --json` | 1 | Registry advisory endpoint error; no current vulnerability result | Restricted network |
| `npm audit --audit-level=high` (escalated) | 1 before fix | 1 critical, 11 moderate in development tree | npm advisory service |
| `npm audit fix` (escalated) | 1 | Critical removed; ten moderate remain; transitive lockfile updated | npm advisory service |
| `npm audit --audit-level=high --omit=dev` | 0 | Zero production vulnerabilities | npm advisory service |
| `$audit = npm audit --audit-level=high --json \| ConvertFrom-Json; Write-Output "exit=$LASTEXITCODE"; $audit.metadata.vulnerabilities \| ConvertTo-Json -Compress` | 0 | 0 critical, 0 high, 10 moderate, 0 low | npm advisory service |
| `gh run view 49126020428 --json conclusion,status,jobs` | 0 | MySQL 8.4 fresh 11 migrations, 010→011 upgrade and isolated restore passed at earlier M11 head | GitHub Actions |
| `gh run view 49127102710 --json status,conclusion,jobs` | 0; workflow failed | Current head passed fresh 12-migration reset, 62 integration tests, 011→012 upgrade, isolated restore and runtime audit grant denial; final Postman step failed before M11 folder with `postman: command not found` | MySQL 8.4 CI |
| `gh run view 49127471030 --json status,conclusion,jobs` | 0 | Final branch head passed lint, typecheck, build, 38 unit, 12 API, fresh 12 migrations, 62 integration, 011→012 upgrade, restore comparison, audit-grant denial and Postman | MySQL 8.4 CI |
| M11 MySQL 8.4 upgrade | 0 in run 49127471030 | Migration 012 upgrade passed | CI |
| Isolated backup restore and integrity | 0 in run 49127471030 | Disposable MySQL 8.4 logical restore compared users, bookings, audits, ledger count/sum, reports and migration count; staging encrypted-backup drill still blocked | CI/staging |
| Staging load test | Not run | Targets unapproved; staging unavailable | Staging |
| `npm run test:postman -- --env-var baseUrl=http://127.0.0.1:3011 --no-report-events` | 0 | 21 requests, 40 assertions, 0 failures; M01–M04 | Local API + MariaDB |
| `gh run view 49127471030 --log` | 0 | Postman M01–M04 21/40, M05 fake 12/20, M11 5/7 requests/assertions; zero failures | CI API + MySQL 8.4 |
| Complete M01–M10 Postman journey | Not run | Manual provider/role fixtures unavailable | Local/staging |
| `node scripts/load/local-rehearsal.mjs` | 0 | 13 workers, 10 s: `/health` 7,792 requests, p95 10.1 ms; `/ready` 7,793 requests, p95 16.7 ms; 0 errors | Loopback API + MariaDB; pre-TS version of same script |
| `postman collection lint postman/collections/ahoden-backend` | 0 | 79 scanned, 0 issues | Local |
| `postman environment lint postman/Ahoden_Local.environment.json --fail-severity warning` | 0 | 1 scanned, 0 issues | Local |
| `postman spec lint openapi/openapi.yaml` | 0 | No local issues; remote governance unavailable | Local |

## Failures fixed and blocked checks

The first typecheck found a Knex generic overload error in the retention query; corrected. The unit startup test twice exceeded Mocha's two-second child-process default on Windows; the test timeout was raised to ten seconds without changing assertions, and the rerun passed 38/38. A later npm advisory lookup succeeded: `cross-spawn` was critical. `npm audit fix` upgraded it to 7.1.2 and left ten moderate development-tree advisories. No critical/high risk acceptance is inferred. CI run 49127102710 passed the new MySQL upgrade, restore and audit privilege checks but failed at the M11 Postman command because it invoked a global binary. The workflow now uses the installed local CLI, and run 49127471030 passed all steps.

## Fixtures, migrations and rollback/forward-fix

Integration reset was guarded to the test database. The retention test inserted labelled old/recent report and summary rows, verified only old rows were removed, and counted the audit event. Migration 012 adds a grant-expiry index and constrained delete trigger; a real-DB test verifies expired grants are removed and active grants remain. The purge is irreversible for rows after commit; restore requires an isolated verified backup and reviewed data reconciliation. Production execution remains disabled.

## Postman and provider evidence

M11 samples include an owner 200 dashboard, manager 403, unauthenticated 401, and owner/manager audit checks. `/health` and `/ready` are in the existing M01 folder. The CI pipeline generated short-lived test-only role tokens and passed the M11 folder (5 requests, 7 assertions). M06–M10 provider/manual fixture journeys were not run end to end. Existing M05 Paystack manual evidence covers some MoMo/refund/webhook cases, but sandbox card, decline and abandoned-payment evidence remain absent. External storage and notification provider checks remain blocked.
