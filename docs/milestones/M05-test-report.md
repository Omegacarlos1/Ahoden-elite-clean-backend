# M05 test report

## Status and environment

- Status: **IMPLEMENTED WITH BLOCKED VERIFICATION**.
- Date: 3 December 2026 (client timezone Africa/Lagos).
- Runtime: Node.js 24.19.0, npm 11.x, Windows PowerShell; local XAMPP MariaDB 10.4.32. Production-equivalent MySQL 8.4 GitHub Actions run 47147439135 succeeded on Ubuntu.
- Guarded test database: `ahoden_elite_clean_test`; development migration database: `ahoden_elite_clean_dev`.
- Payment provider evidence: local in-memory fake only. No Paystack sandbox credentials were present or used.

## Verification

| Exact command | Exit | Result | Environment |
| --- | ---: | --- | --- |
| `npm run lint` | 0 | 0 errors/warnings | Local |
| `npm run typecheck` | 0 | strict TypeScript check passed | Local |
| `npm run build` | 0 | clean compiled build passed | Local |
| `npm run test:unit` | 0 | 28 pass, 0 fail, 0 skip; includes current timestamped webhook signature checks | Node/local |
| `npm run test:api` | 0 | 12 pass, 0 fail, 0 skip | Supertest/local |
| `npm run test:integration` | 0 | 43 pass, 0 fail, 0 skip; fresh 5-migration test schema | Real MariaDB 10.4.32 |
| `npm run db:migrate` | 0 | batch 5, migration 005 applied to development | Real MariaDB 10.4.32 |
| `postman spec lint openapi/openapi.yaml` | 0 | 0 local specification issues; remote governance unavailable | Local CLI |
| `postman collection lint postman/Ahoden_Backend.postman_collection.json` | 0 | 0 issues | Local CLI |
| `postman environment lint postman/Ahoden_Local.environment.json --fail-severity warning` | 0 | 0 issues | Local CLI |
| `npm run test:postman -- --env-var baseUrl=http://127.0.0.1:3001 --no-report-events` | 0 | 21 requests, 40 assertions, 0 failures | Compiled API + MariaDB |
| `npm run test:postman:m05 -- --env-var baseUrl=http://127.0.0.1:3002 --no-report-events` | 0 | 12 requests, 20 assertions, 0 failures | Compiled API + MariaDB + local fake |
| GitHub Actions `backend-ci` run 47147439135 on `399aeed` | 0 | `npm ci`, lint, typecheck, build, guarded migrations, 25 unit pass, 12 API pass, 42 integration pass, M01-M04 Postman 21/40 pass, M05 Postman 12/20 pass | Ubuntu + MySQL 8.4 |
| Paystack sandbox checkout/webhook/refund | not run | Blocked: no approved gateway, merchant identity or test credentials | Gateway sandbox |

The local unit count includes the user's pre-existing uncommitted database startup tests; those files were not created as part of M05. The 43 real-database tests include all M02-M04 prerequisite regressions plus nine M05 scenarios. The separate Postman M05 run only proves local fake checkout and negative signature handling, not paid settlement. The current Paystack timestamped signature was tested with synthetic bytes through the raw HTTP route, not a real Paystack delivery.

## Acceptance and regression coverage

M05 real-database cases verify ownership, idempotent checkout, browser return isolation, bad raw-body signatures, amount/currency/reference/merchant mismatches, duplicate and late events, one-time settlement, owner-only review, no self approval, double-execution rejection, concurrent refund cap, partial/full/refund failure, unknown refund reservation, approved discount amount, late-discount rejection, failed booking status, and recovery after provider success with a lost initialize response. Existing M04 concurrency, M03 pricing and M02 authorization/audit suites all passed.

## Failures fixed and blocked checks

1. First M05 fixture collided with an M04 slot start timestamp. The synthetic M05 fixture moved to a distinct future date; no production rule changed.
2. The first webhook test failed because the HMAC SHA512 validator expected 64 hex characters. It now checks 128 hex characters and timing-safe equality.
3. The first M05 Postman run on port 3001 reached an older listener and returned three 500 responses. The clean compiled server on port 3002 passed 12 requests/20 assertions. The existing listener was left untouched.
4. OpenAPI lint initially found three unquoted comma-containing response descriptions. They were quoted; the rerun found no local issues.
5. Paystack sandbox remains unverified; no fake result is reported as sandbox evidence. Manual refund/approval Postman samples were not executed.

## Migration and rollback/forward-fix

Migration 005 is additive and installed append-only payment history. Local test reset and MySQL 8.4 CI verified clean application from migration 001 through 005. A production backup, upgrade rehearsal against real data, trigger privilege check and forward-fix plan remain prerequisites. Do not run the down migration against financial production history.

## Next milestone prompt

The full M06 prompt is in `docs/prompts/M06.md` and copied in `M05-summary.md`. M06 has not started.
