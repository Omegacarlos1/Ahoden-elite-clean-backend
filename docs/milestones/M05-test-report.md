# M05 test report

## Status and environment

- Status: **IMPLEMENTED WITH BLOCKED VERIFICATION**.
- Client acceptance: approved by the user on 7 December 2026 with remaining Paystack sandbox checks deferred. This is not technical verification or production authorization.
- Date: 3 December 2026 (client timezone Africa/Lagos).
- Runtime: Node.js 24.19.0, npm 11.x, Windows PowerShell; local XAMPP MariaDB 10.4.32. Production-equivalent MySQL 8.4 GitHub Actions run 47147439135 succeeded on Ubuntu.
- Guarded test database: `ahoden_elite_clean_test`; development migration database: `ahoden_elite_clean_dev`.
- Payment provider evidence: local in-memory fake only. No Paystack sandbox credentials were present or used.

## Verification

The table below records the original 3 December verification run. The 7 December manual evidence and deferred checks are recorded separately below; earlier "not run" entries are historical, not a claim that no later sandbox activity occurred.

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

### Manual recording reviewed 7 December 2026

Reviewed the user-supplied 76.4-second screen recording `Recording 2026-12-07 141309.mp4` (local Videos folder). Visible Postman responses show a GHS 55,000-minor-unit MoMo attempt moving from `pending` to `succeeded`, with the owned booking reporting `paymentStatus: paid`; owner review of a refund returning `approved` (200); a second review rejected with `ALREADY_REVIEWED` (409); refund execution returning `unknown` (200); owner reconciliation returning 200 with `paymentsAttempted: 4` and `refundsAttempted: 1`; a discount request and replay returning the same requested result (201); and manager review denied (403). The recording also shows earlier unknown checkout attempts. These are observed manual results, not an automated test run.

The recording does **not** show Paystack dashboard transaction/refund references, signed webhook delivery or replay evidence, a confirmed provider refund outcome after `unknown`, or separate partial and full refund completion. A reconciliation attempt count is not proof that an unknown refund settled. Keep the Paystack sandbox and milestone verification gate open until those results are documented and checked; do not infer them from request names or the user's statement that every test was run.

### Paystack partial refund reconciliation follow-up, 7 December 2026

The user supplied a Paystack Test Mode screenshot showing a **processed GHS 10.00 partial refund** against a GHS 550.00 MoMo transaction. A read-only Paystack refund lookup for financial request `3cff8880-6e21-4e28-b2f8-b9b12b45db6d` returned `success`, amount `1000`, currency `GHS`, and the original `aec_` payment reference. The local development database initially still held the request as `unknown` because reconciliation compared that reference only with the numeric Paystack transaction ID. Reconciliation now accepts either independently verified identifier while still requiring the exact amount and currency. After the fix, the local development request is `completed`, the booking remains `paid` for a partial refund, and one `refund.completed` history event exists for GHS 10.00. No second refund execution was sent to Paystack.

Verification of this fix: `npm run lint` exit 0; `npm run typecheck` exit 0; `npm run test:integration` exit 0 with 43 passing against guarded XAMPP MariaDB and fresh migrations 001–005; `npm run test:api` exit 0 with 12 passing; `node --env-file-if-exists=.env.test.local ./node_modules/mocha/bin/mocha.js --reporter dot --timeout 10000 "dist/tests/unit/**/*.test.js"` exit 0 with 31 passing. The new real-database case rejects a mismatched payment reference, settles the matching unknown refund once, keeps a partially refunded booking paid, and prevents duplicate completion history. MySQL 8.4 CI has not been rerun for this fix. Signed Paystack webhook delivery and a full sandbox refund remain unverified.

### Full refund follow-up, 7 December 2026

The user supplied a Postman response for booking `86364367-4858-44ab-a916-9eb88d2062c2` showing `paymentStatus: refunded` after a GHS 550.00 full refund. The local development database has one GHS 55,000-minor-unit refund request in `completed` state and one matching `refund.completed` history event. A separate read-only Paystack Test Mode lookup for request `d91cc517-303f-4230-9b29-1382ca4454e1` returned `success`, amount `55000`, currency `GHS`, and the original payment reference. This confirms the full refund outcome and the backend's matching state without another refund execution. The user's earlier dashboard screenshot showed `Processing`; the later provider lookup provides the final confirmation. Signed Paystack webhook delivery remains unverified: a reported ngrok POST returned 401, and header capture was initially inconclusive. MySQL 8.4 CI has not been rerun for the reconciliation fix.

### Dual-header webhook follow-up, 7 December 2026

The user inspected a Paystack-origin refund webhook in ngrok and confirmed that both `Paystack-Signature` and `X-Paystack-Signature` were present. The backend returned 401 `INVALID_SIGNATURE`. The local setup has no `PAYSTACK_WEBHOOK_SECRET`; the adapter previously preferred the timestamped header whenever present and therefore rejected the event without checking the validatable legacy header. The adapter now uses the legacy HMAC only when no separate webhook signing secret is configured. Once configured, it requires the timestamped signature and refuses downgrade on mismatch. `npm run lint` exit 0, `npm run typecheck` exit 0, and `npm run test:unit` exit 0 with 31 passing, including valid and invalid dual-header cases. A fresh Paystack-origin delivery returning 200 remains outstanding, as does MySQL 8.4 CI for the current changes.

### Paystack webhook acceptance follow-up, 7 December 2026

After removing an unconfirmed local signing-secret value and restarting the backend, the user supplied an ngrok request detail screenshot for a new `POST /api/v1/payments/webhooks/paystack` at 5:38 PM showing HTTP 200, `application/json`, and 1,325 captured request bytes. The prior capture established that Paystack was sending both signature headers. The Paystack route returns 200 only after the provider verifies a raw-body signature and records the event or detects a duplicate. This establishes successful Paystack Test Mode webhook acceptance through the tunnel using the legacy signature path. The new screenshot does not show the event type or database inbox row, so those are not claimed separately. MySQL 8.4 CI for the uncommitted fixes remains outstanding.

### MySQL 8.4 CI follow-up, 7 December 2026

GitHub Actions [backend-ci run 47870521148](https://github.com/Omegacarlos1/Ahoden-elite-clean-backend/actions/runs/47870521148) passed on pushed commit `ecbf16ff1a2ab5c267933c1321a1242cf20431ba` using the `mysql:8.4` service. The job completed `npm ci`, lint, typecheck, build, a guarded clean five-migration database reset, 29 unit tests, 12 API tests, 43 integration tests, and both local Postman smoke suites (40 and 20 assertions respectively), all with zero failures. The local run before push passed lint, typecheck, 31 unit tests, 12 API tests, and 43 MariaDB integration tests. The CI unit count excludes two uncommitted database-startup tests unrelated to M05. Sandbox card, decline, and abandoned-payment cases remain without recorded manual evidence; production gateway/merchant approval remains pending. M05 therefore remains `IMPLEMENTED WITH BLOCKED VERIFICATION` despite passing CI.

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

## F06 local return URL follow-up, 16 December 2026

User-provided browser evidence showed HTTP 400 `VALIDATION_ERROR` on `returnUrl` when the local frontend submitted `http://localhost:5173/booking/{id}/payment`. The backend route accepted only HTTPS or HTTP 127.0.0.1. The user authorized a backend development-only fix. Unit tests now cover the exact configured local origin, wrong port, lookalike host, and production HTTPS/origin restrictions. A real-database integration case covers rejected and accepted local origins with one persisted attempt. Local environment has no `.env.test.local` target, so the database integration case was not executed locally. GitHub Actions MySQL 8.4 [run 49846237359](https://github.com/Omegacarlos1/Ahoden-elite-clean-backend/actions/runs/49846237359) and [run 49846330357](https://github.com/Omegacarlos1/Ahoden-elite-clean-backend/actions/runs/49846330357) passed with the integration case. Local `npm ci`, lint, typecheck, build, 38 unit tests and 12 API tests passed. No provider sandbox payment was created by these tests. No schema migration or production payment activation is involved.
