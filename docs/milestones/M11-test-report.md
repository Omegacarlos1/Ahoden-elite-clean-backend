# M11 test report

## Status and environment

**IMPLEMENTED WITH BLOCKED VERIFICATION**. Windows PowerShell, local XAMPP MariaDB test database; CI production-equivalent MySQL 8.4 has not run for M11. This report distinguishes M11 execution from earlier M10 CI and sandbox evidence.

## Verification

| Command | Exit | Actual result | Environment |
| --- | ---: | --- | --- |
| `npm run lint` | 0 | No lint errors before final docs/sample additions | Local |
| `npm run typecheck` | 0 after fix | Strict TypeScript pass | Local |
| `npm run build` | 0 after fix | Build pass | Local |
| `npm run test:unit` | 0 after timeout adjustment | 38 pass, 0 fail; two earlier runs had 37 pass, 1 startup timeout | Local |
| `npm run test:api` | 0 | 12 pass, 0 fail | Local |
| `npm run test:integration` | 0 | 62 pass, 0 fail; guarded reset applied 11 fresh migrations | XAMPP MariaDB |
| `npm audit --json` | 1 | Registry advisory endpoint error; no current vulnerability result | Restricted network |
| `npm audit --json` (escalated) | Interrupted | No response after extended wait; no current vulnerability result | Network |
| M11 MySQL 8.4 fresh and upgrade | Not run | Blocked | CI/staging |
| Isolated backup restore and integrity | Not run | Blocked | Staging |
| Staging load test | Not run | Targets unapproved; staging unavailable | Staging |
| Complete M01–M10 Postman journey | Not run | Manual provider/role fixtures unavailable | Local/staging |
| `postman collection lint postman/collections/ahoden-backend` | 0 | 77 scanned, 0 issues | Local |
| `postman environment lint postman/Ahoden_Local.environment.json --fail-severity warning` | 0 | 1 scanned, 0 issues | Local |
| `postman spec lint openapi/openapi.yaml` | 0 | No local issues; remote governance unavailable | Local |

## Failures fixed and blocked checks

The first typecheck found a Knex generic overload error in the retention query; corrected. The unit startup test twice exceeded Mocha's two-second child-process default on Windows; the test timeout was raised to ten seconds without changing assertions, and the rerun passed 38/38. The npm advisory lookup failed even after escalation; a prior M10 advisory report recorded a critical development dependency finding, so this milestone cannot pass the security gate. No current audit result or risk acceptance is inferred.

## Fixtures, migrations and rollback/forward-fix

Integration reset was guarded to the test database. The retention test inserted labelled old/recent report and summary rows, verified only old rows were removed, and counted the audit event. No M11 migration exists. The purge is irreversible for rows after commit; restore requires an isolated verified backup and reviewed data reconciliation. Production execution remains disabled.

## Postman and provider evidence

M11 samples include an owner 200 dashboard, manager 403, and unauthenticated 401. `/health` and `/ready` are in the existing M01 folder. These are samples until run with local role tokens; they are not a complete smoke result. Existing M05 Paystack manual evidence covers some MoMo/refund/webhook cases, but sandbox card, decline and abandoned-payment evidence remain absent. External storage and notification provider checks remain blocked.
