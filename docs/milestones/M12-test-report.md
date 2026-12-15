# M12 test report — 15 December 2026

## Status and environment

Status: **IMPLEMENTED WITH BLOCKED VERIFICATION**. Windows local XAMPP MariaDB 10.4.32, Node.js v24.19.0, npm 11.17.0. GitHub Actions independently verified MySQL 8.4. No real customer messages or provider calls were made.

## Actual commands and results

| Command | Exit | Result |
| --- | ---: | --- |
| `npm run typecheck` | 0 | Strict TypeScript passed after Knex type fixes |
| `npm run lint` | 0 | ESLint passed after type-safe query fixes |
| `npm run build` | 0 | Build passed |
| `npm run test:unit` | 0 | 38 passed, 0 failed |
| `npm run test:api` | 0 | 12 passed, 0 failed |
| `npm run db:test:reset` | 0 | 13 fresh migrations, deterministic fixtures |
| `node --env-file-if-exists=.env.test.local ./node_modules/mocha/bin/mocha.js --reporter spec --timeout 30000 dist/tests/integration/customer-self-service.test.js` | 0 | 6 passed, 0 failed; fake email adapter only |
| `npm run test:integration` | 0 | 68 passed, 0 failed; all applicable prior integration regressions |
| `npm run db:migrate` | 0 | Guarded local development database; 2 pending migrations applied |
| `npm run db:seed:dev` | 0 | Labelled M03 fixture seeded for manual tests |

Initial `npm run db:test:reset` exited 1 because local MariaDB was stopped (`ECONNREFUSED 127.0.0.1:3306`). XAMPP MariaDB was started; the same command then passed. An initial typecheck and lint run found strict Knex typings in new files; those were corrected and both checks passed. The final 68-test cumulative integration run passed after the booking notification assertion was added.

MySQL 8.4 GitHub Actions run 49636664749 passed lint, typecheck, build, unit, API and cumulative integration, then failed in the isolated upgrade drill because its script still expected only migration 012. The drill now checks both pending migrations 012 and 013 and their schema objects.
Run 49637695975 passed the upgraded 001–011 to 013 drill and the same core checks, then failed at an older restore assertion expecting 12 migrations. The restore gate now expects 13.
Run 49638464536 passed all CI steps on MySQL 8.4: fresh 13-migration setup, unit/API/cumulative integration, 001–011 to 013 upgrade, isolated restore, runtime audit-grant denial and existing M01–M05/M11 Postman smoke. This run did not execute the M12 manual Postman folder or call Resend.

## Blocked and unrun checks

- Resend sandbox/send, delivery receipt, bounce and actual inbox checks: blocked on provider selection, credentials, verified sender and receiving inbox.
- M12 manual Postman results: individual screenshots were shared, but a complete request-by-request result log has not been supplied.
- The client approved the M12 handoff on 15 December 2026, but no complete M12 manual result log or pass/fail count was supplied. Individual screenshots and questions are not counted as a complete suite.
- Production contact and customer email activation: disabled and not authorized.
- M11 technical prerequisite: remains blocked independently of M12 local checks.

## Test fixtures and safety

Integration tests use a dedicated resettable `_test` database with deterministic M03 service/slot fixtures and disposable customer IDs. The email worker test uses an in-memory fake adapter that fails once then succeeds; it makes no network call. Development fixture seeding is idempotent and guarded to the local `_dev` database. No production database was touched.
