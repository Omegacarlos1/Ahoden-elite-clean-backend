# Ahoden Elite Clean backend

Modular Node.js/Express API for Ahoden Elite Clean. M04 adds idempotent
quote-to-booking conversion, transactional capacity reservations, customer booking
history, policy-governed cancellation/rescheduling, cleaner availability, and
concurrency-safe job assignment to the M01–M03 platform.

## Requirements

- Node.js 24 LTS and npm 11
- XAMPP MariaDB 10.4+ for local development
- Production target: MySQL 8.4 LTS (verified separately in CI)
- Windows PowerShell 5.1+

## Windows/XAMPP setup

1. Start **MySQL** from the XAMPP Control Panel.
2. From the repository root, create the isolated databases and accounts:

   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\setup-xampp.ps1 -UseBlankRootPassword
   ```

   Omit `-UseBlankRootPassword` to receive a secure password prompt if the local
   root account has a password. The script creates development/test databases,
   separate migration/runtime accounts, and ignored `.env.local` files. It never
   prints generated passwords.

3. Apply development migrations and recreate the guarded test schema:

   ```powershell
   npm install
   npm run db:migrate
   npm run db:test:reset
   ```

4. Start the API:

   ```powershell
   npm run dev
   ```

   `GET http://127.0.0.1:3000/health` checks the process; `GET /ready` also checks
   database connectivity.

   M10 local reports use inclusive Africa/Accra `from`/`to` dates. Owner KPIs
   derive gross receipts and refunds from the payment history ledger; owner
   exports return bounded JSON pages. A local worker generates queued PDF
   reports and weekly summaries and processes the durable notification outbox.
   Socket.IO clients send the short-lived access token in `auth.token`; the
   server assigns rooms and REST remains the source after reconnect. Production
   M10 routes and worker are disabled pending approved report fields, templates,
   notification provider and delivery policy. No external messages are sent by
   the local adapter.

   M03 development catalogue data must set `developmentOnly: true`. Final prices,
   taxes, zones, hours, capacity, and policies are unresolved and cannot be
   activated for production while `CATALOGUE_PRODUCTION_ACTIVATION_ENABLED=false`.
   Keep that gate disabled until the client owner approves the launch configuration
   and supplies a recorded approval reference. Quotes expire after
   `QUOTE_TTL_SECONDS` (900 seconds by default).

   M04 capacity holds expire after `BOOKING_RESERVATION_TTL_SECONDS` (900 seconds
   by default). Customer-created prepaid bookings remain `pending_payment`; M04
   exposes no route that can mark them paid. Manager assignment requires a
   confirmed booking with verified paid state, which M05 will establish through
   provider verification. There is no approved-credit bypass.

   M05 adds hosted GHS payment attempts, signed raw-body webhooks, independent
   verification, a durable event inbox, and owner-reviewed financial requests.
   `PAYMENT_PROVIDER=fake` is local/test only. Paystack is a provisional adapter;
   `PAYMENTS_PRODUCTION_ENABLED=false` keeps production payment routes disabled
   until the client approves the merchant, gateway, and policies. Put any Paystack
   secret only in an ignored local or deployment secret store. A 60-second worker
   reconciles pending/unknown attempts and unknown refunds by provider reference.
   Browser return URLs never set paid state. See `docs/milestones/M05-summary.md`
   for test limits and pending provider decisions.

## Verification

```powershell
npm run lint
npm run typecheck
npm run build
npm run test:unit
npm run test:api
npm run test:integration
npm run test:postman
```

`db:test:reset` refuses to run unless the environment is `test`, the host is
allowlisted, the database ends in `_test`, and `ALLOW_TEST_DATABASE_RESET=true`.
It rolls back only versioned project migrations and deletes only namespaced test
fixtures. Never point local environment files at production.

## API conventions

- Versioned business routes use `/api/v1`; platform probes remain `/health` and
  `/ready`.
- Success responses use `{ "data": ..., "meta": ... }`; health probes use
  `{ "status": ... }`.
- Errors use `{ "error": { "code", "message", "details"? }, "requestId" }`.
- Pagination uses one-based `page`, defaults `pageSize` to 25, and caps it at 100.
- Request IDs are returned in `x-request-id`. Logs are structured JSON with
  credentials, tokens, cookies, and authorization headers redacted.
- Money uses integer GHS minor units and explicit tax basis points/amounts. Quote
  request bodies cannot supply amounts, tax, currency, customer IDs, or zone IDs.
- UTC instants are rendered for operations as `Africa/Accra` business time.
  Recurring services carry schedule and per-occurrence-upfront policy snapshots;
  M03 intentionally creates no recurring billing engine.
- Booking creation and job assignment require `Idempotency-Key`. Booking, job,
  and payment states remain separate, and state/version conflicts return `409`.

See [database setup](docs/database-setup.md), [OpenAPI](openapi/openapi.yaml), and
[architecture decisions](docs/architecture/ADR-001-runtime-and-data-access.md) and
[authentication ADR](docs/architecture/ADR-002-authentication-and-session-security.md).

# M06 attendance and photo evidence (development only)

The M06 routes are disabled in production while GPS policy, photo retention, and private storage provider decisions remain pending. Local photo bytes are stored in the development/test MySQL database; this adapter is not a production object store. Run `npm run db:migrate` against the guarded development database or `npm run test:integration` against the guarded test database to apply migration 006. The integration suite includes labelled paid-job fixtures, assigned cleaners, location checks, consent, photo verification, and completion gating.

The M06 Postman folder is a manual sample set. Supply development-only `jobId`, role tokens, and `serviceId` in the secret-free environment template; the consent, photo, and download grant requests capture their IDs. Upload `tests/fixtures/m06-test-photo.jpg` as raw `image/jpeg` bytes and use its SHA-256 in the environment template. See `docs/postman/M06-samples.md` for request order and expected negative cases. Do not use customer photos or production credentials in these fixtures.

## M07 working hours (development only)

Migration 007 adds append-only attendance time corrections and payroll export records. Manager/owner routes list attendance intervals and download CSV or XLSX for an inclusive `from`/`to` period of at most 31 days, with optional `cleanerId`. Dates use `Africa/Accra`; rows show UTC timestamps, approved whole minutes, excluded interval status, and source event/correction IDs. No wage, salary, or deductions are calculated. Production M07 routes remain disabled pending attendance and export policy approval. See [M07 summary](docs/milestones/M07-summary.md) and [test report](docs/milestones/M07-test-report.md).

## M08 feedback (development only)

Migrations 008 and 009 add server-recorded completion time, append-only ratings/complaints/re-clean requests and manager notes, and a durable owner alert queue. A customer can submit one of each kind for their completed job. The local re-clean fixture accepts a request through exactly 24 hours after completion; this interpretation and eligibility/exclusions are awaiting owner approval. Owner alerts are queryable at `GET /api/v1/feedback/alerts`, including delivery status and failure fields. External delivery is not configured, so queued alerts remain pending. All M08 routes return 503 in production. The M08 Postman folder needs a labelled local completed job and role tokens; it is a manual sample set. See [M08 summary](docs/milestones/M08-summary.md) and [test report](docs/milestones/M08-test-report.md).
# M09 inventory and equipment (local/test only)

Migration `202612120010_inventory` creates supply items, append-only stock movements, alerts, equipment assignments and issue reports. Manager/owner can create items, post receipts, register and assign equipment, view balances, alerts and service/bedroom consumption groups. Cleaners can post supply use for assigned active jobs and report issues on equipment assigned to them. Owner-only adjustments and reversals require a reason. Every stock POST requires an `Idempotency-Key` header. Exact quantities use strings with up to three decimal places and one of `litre`, `kilogram`, or `piece`.

M09 production routes return 503 until B-008 stock and equipment policy is approved. Apply the versioned migration with a verified backup and migration credentials; do not roll back after real movements exist. Use a reviewed forward fix. See `docs/milestones/M09-summary.md` for fixtures and blocked verification.
# M12 customer self service (local development)

Run the reviewed migration with `npm run db:migrate` before testing the new routes. `PATCH /api/v1/auth/me` updates only the customer display name; `PATCH` and `DELETE /api/v1/addresses/:addressId` edit or soft delete an owned address. `GET /api/v1/appointments/availability` lists advisory free slots for an owned address and active service. `GET /api/v1/notifications` lists owned in-app notices. Public `POST /api/v1/contact` stores a submission locally and queues email delivery.

Email delivery is off by default. The provisional Resend adapter requires `CUSTOMER_EMAIL_DELIVERY_ENABLED=true`, `RESEND_API_KEY`, `EMAIL_FROM` from a verified domain, and `CONTACT_INBOX` in nonproduction. Tests use a fake adapter and never send real messages. Production contact and external customer email remain disabled pending provider, inbox, privacy, and release decisions. See `docs/postman/M12-manual-customer-self-service.md` for hand-created Postman requests.
