# Paystack test-mode setup for M05

This is a **test-only** setup. It does not approve live payments, production migrations, or launch. M05 remains `IMPLEMENTED WITH BLOCKED VERIFICATION` until a real Paystack test-mode checkout, webhook and refund are evidenced against the approved merchant account.

## One-time decisions and account ownership

1. The client owner confirms Paystack as the intended gateway, the Ghana merchant entity, GHS collection, desired MoMo networks (MTN, Telecel, AirtelTigo), refund policy and who can approve refunds. Record the decision in `docs/decisions.md`. Paystack is currently only a provisional adapter.
2. The client creates and owns the Paystack Ghana business account in [Test Mode](https://support.paystack.com/en/articles/2125634). Invite the developer with delegated access instead of transferring the account password. Live activation and compliance documents are a separate later task.
3. In the Paystack Dashboard's **Test Mode**, open **Settings → API Keys & Webhooks** (or **Developers → API configuration** in the newer dashboard). Obtain the **Test Secret Key**. Generate a **test webhook signing secret** (`whsec_...`) for the current `Paystack-Signature` header. Test and live keys/signing secrets are separate. [Keys guide](https://support.paystack.com/en/articles/2123458), [webhook signing guide](https://paystack.com/docs/payments/webhooks/).

## Backend configuration

Use an isolated nonproduction database with migration 005 applied. On a local XAMPP development installation, put these settings in ignored `.env.local`; use a staging secret store if the webhook receiver is hosted. Never paste keys into chat, Postman exports, issues, commits, or screenshots.

```dotenv
NODE_ENV=development
PAYMENT_PROVIDER=paystack
PAYSTACK_SECRET_KEY=sk_test_<test-secret-from-dashboard>
PAYSTACK_WEBHOOK_SECRET=whsec_<test-signing-secret-from-dashboard>
PAYMENT_MERCHANT_CONTEXT=ahoden-elite-clean-test-v1
PAYMENTS_PRODUCTION_ENABLED=false
```

`PAYMENT_MERCHANT_CONTEXT` is a stable, nonsecret label chosen for this integration. The backend stores it with each attempt and checks it in Paystack's verified transaction metadata. Do not change it midway through open test transactions. The server uses only the secret key for hosted checkout; it does not require the public key. Leave `PAYMENTS_PRODUCTION_ENABLED=false` and never use a live key during this milestone.

Apply migrations with `npm run db:migrate`, then start the API with `npm run dev`. Confirm `/ready` returns 200. Use a new booking with an unexpired reservation; the default payment hold is 15 minutes.

If checkout responds `201` with `state: "unknown"` and `checkoutUrl: null`, do not create a second attempt for that booking. Check the backend terminal for `Payment checkout initialization is uncertain`. The log contains `reason` and, for a Paystack HTTP rejection, `providerStatus` and `providerCategory`; it excludes the provider response body and credentials. `provider_http_error` means Paystack returned a non-2xx response, `network_error` means the HTTP request failed, `timeout` means it exceeded the request deadline, and `invalid_provider_response` means the returned data did not contain a usable checkout URL. The fixed `providerCategory` is a hint based on Paystack's message, not a confirmed account diagnosis; `unclassified` means the message did not match a known category. Inspect the matching Test Mode account and configuration, reconcile the original attempt, and use a fresh booking only after diagnosing the cause.

The category matcher distinguishes an email address from an IP address. An earlier version classified any provider message containing `address` as `ip_not_allowed`; a `400` with that category from the earlier version is therefore inconclusive. Use the corrected logger before deciding that an IP whitelist is at fault.

## Stable webhook endpoint

The Paystack **test-mode webhook URL** must be a public HTTPS address that reaches this backend at:

```text
https://<stable-staging-host>/api/v1/payments/webhooks/paystack
```

Set that URL in the Test Mode dashboard. A stable staging host avoids repeated dashboard edits. For local testing, a temporary HTTPS tunnel can forward to port 3000, but its URL must be updated in Paystack whenever it changes. Paystack cannot call `localhost`. Keep the backend and tunnel running during tests. The adapter verifies the raw body and timestamped `Paystack-Signature` using `PAYSTACK_WEBHOOK_SECRET` when configured. If no separate signing secret is configured, it verifies the older `X-Paystack-Signature` with `PAYSTACK_SECRET_KEY`, even when Paystack sends both headers. Once a signing secret is configured, an invalid timestamped signature cannot fall back to the older header. [Webhook setup and local tunnel instructions](https://paystack.com/docs/v2/developer-tools/integration/webhooks).

The browser return URL never marks a booking paid. Production requires a separate HTTPS page whose exact origin is listed in `CORS_ORIGINS`. For a local development or test frontend, `http://localhost:5173` and `http://127.0.0.1:5173` are accepted only when the exact origin is listed in the backend's `CORS_ORIGINS`; an arbitrary HTTP host or different port is rejected. Keep the same frontend hostname through sign-in and the provider return so cookies remain available.

## Sandbox acceptance run

Use labelled test customer, manager and MFA-enabled owner accounts. Do not run the automated `test:postman:m05` folder against Paystack: it asserts the local fake checkout URL. Use the manual M05 collection samples or call these routes with local role tokens:

1. Create a fresh quote and booking using the M03/M04 flow. With the customer token, call `POST /api/v1/bookings/{bookingId}/payment-attempts`, unique `Idempotency-Key`, and body `{"method":"momo","returnUrl":"https://<approved-test-frontend>/payment-return"}`. Expect 201 with GHS minor-unit amount and an HTTPS Paystack checkout URL.
2. Open the returned checkout URL. Use Paystack's [Ghana test MoMo number](https://paystack.com/docs/v2/gh/developer-tools/integration/test-payments) for MTN, or repeat with `method: "card"` and one of the listed test cards. Use only Paystack test details in the hosted page; never submit card details to this API. Complete a success, a decline and an abandoned/pending case on separate fresh bookings.
3. Confirm the Paystack Test Mode dashboard shows the transaction and webhook delivery. The backend should return 200 for a signed event, persist it in `payment_inbox`, independently verify the reference/amount/currency/merchant context, and move the booking to paid once. Call `GET /api/v1/bookings/{bookingId}/payments` and compare the booking, attempt and `payment_history` records. Resend the same webhook from the dashboard and confirm no second credit. A browser redirect by itself must leave payment pending. [Webhook delivery history and resend](https://support.paystack.com/en/articles/10609026).
4. For a paid test booking, have a manager create a refund request with a unique `Idempotency-Key`. Have the owner review it, then execute it once. Confirm the Paystack Test Mode refund reference matches the request ID, and wait for independent `GET /refund?reference=...` reconciliation to show `processed`, `failed`, or `needs-attention`. Test a partial refund and a full refund separately; the latter should mark the booking refunded only after provider confirmation. [Refund lifecycle and reference lookup](https://paystack.com/docs/payments/refunds/).
5. Verify negative cases in the integration suite and with controlled sandbox events where available: bad/missing signature, changed amount/currency/reference, duplicate event, late event, provider timeout and refund failure. Do not edit Paystack event payloads and then treat them as provider-signed evidence. Run `npm run lint`, `npm run typecheck`, `npm run build`, `npm run test:unit`, `npm run test:api`, `npm run test:integration` and both Postman smoke scripts against their intended local fake environment.

Record the test-mode transaction and refund references, webhook delivery IDs, expected/actual HTTP statuses, booking/payment states, Paystack test-mode screenshots with secrets redacted, exact commands and CI run in `docs/milestones/M05-test-report.md`. These are evidence, not a production payment authorization.

## What remains after the sandbox passes

Keep the production gate disabled. Before live activation, the client must approve final prices, cancellation/refund rules, merchant/settlement account, fees and MoMo network coverage; complete Paystack compliance; configure separate live keys and live webhook URL; test a specifically authorized live payment/refund; and complete the release gates. Test Mode approval alone cannot remove those production decisions.
