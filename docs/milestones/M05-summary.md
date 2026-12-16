# M05 Payments reconciliation and financial approvals summary

## Status and scope

- Status: **IMPLEMENTED WITH BLOCKED VERIFICATION**. A 7 December 2026 manual recording shows a successful GHS MoMo payment and approval checks; later Paystack evidence and read-only lookups confirm a processed GHS 10.00 partial refund and a successful GHS 550.00 full refund. The local backend reconciles both after a reference-matching fix. A new Paystack webhook POST returned 200 through ngrok after the dual-header verifier fix. MySQL 8.4 [CI run 47870521148](https://github.com/Omegacarlos1/Ahoden-elite-clean-backend/actions/runs/47870521148) passed for these fixes. Sandbox card, decline, and abandoned-payment cases lack recorded manual evidence. The user approved M05 on 7 December 2026 with deferred checks; technical verification and production release remain separate.
- Branch: `feature/B05-payments-reconciliation-financial-approvals`.
- Prerequisite: M04 was technically verified and client accepted on 3 December 2026; MySQL 8.4 Actions run 41858205596 passed. M04 is not merged.
- PRD mapping: 4.2 hosted MoMo/card, payment state and reconciliation; 4.6 discounts, refunds and audit; 6 provider integration and secure server architecture.

## Acceptance evidence

| Criterion | Evidence | Result |
| --- | --- | --- |
| Browser return cannot pay | No callback route changes state; integration test checks state stays pending after checkout. Only provider verify can settle. | Local PASS |
| Signed raw webhooks and durable inbox | Raw body HMAC SHA512, unique event hash, persisted inbox before verification; bad signature and replay tests. | Local PASS |
| Reference, amount, currency, merchant | `reconcile` compares all four against attempt snapshot; wrong values leave booking pending. | Local PASS |
| Duplicate/out-of-order events | Locked booking/attempt settlement, unique inbox event key; duplicate and late failure tests show one settlement. | Local PASS |
| Unknown provider outcomes | Intent persists before external call, uncertain checkout stays `unknown`, provider verification later settles; no repeat initialize on replay. | Local PASS |
| Refund approval and cap | Manager request, separate owner review, owner execution; duplicate execution and concurrent over-cap request rejected. | Local PASS |
| Partial/refund failure | Partial refund leaves booking paid; failed and unknown outcomes are recorded, unknown amount reserves cap. | Local PASS |
| Failed and fully refunded display states | A failed final attempt flags the booking failed; a full approved refund flags it refunded. | Local PASS |
| Discount approval | Manager request, separate owner review, approved discount applied to checkout snapshot; late discount rejected. | Local PASS |
| Paystack sandbox | A Ghana Test Mode key was used for a successful GHS MoMo payment, a provider-confirmed processed GHS 10.00 partial refund, and a provider-confirmed successful GHS 550.00 full refund. A Paystack webhook POST returned 200 through ngrok after the dual-header verifier fix. | Sandbox evidence recorded; CI pending |
| Production-equivalent MySQL 8.4 | GitHub Actions run 47147439135 on commit `399aeed` passed 25 unit, 12 API, 42 integration tests and both smoke suites. | PASS |
| Current M05 fixes on MySQL 8.4 | GitHub Actions run 47870521148 on commit `ecbf16f` passed 29 unit, 12 API, 43 integration tests and both smoke suites. | PASS |

## Implementation and API/schema changes

- Migration 005 adds `payment_attempts`, `payment_inbox`, append-only `payment_history`, and `financial_requests`, with unique references/event keys and no-delete triggers. Payment history additionally rejects updates.
- Payment provider interface has a local fake and a provisional Paystack adapter for hosted GHS MoMo/card, signed webhook validation, transaction verification and refund lookup. The adapter now verifies Paystack's current timestamped `Paystack-Signature` with a test signing secret, while retaining the older `X-Paystack-Signature` fallback. Adapter HTTP contract tests use mocked Paystack responses; they are separate from sandbox evidence. Paystack selection, network coverage, merchant identity and settlement terms still need client confirmation.
- Customer endpoints create idempotent hosted attempts and list owned payment state. Managers request refunds/discounts with idempotency keys. Owners review, execute approved refunds and trigger reconciliation. A bounded 60-second worker also checks pending/unknown outcomes.
- External initialize, verify and refund calls occur outside SQL transactions. State changes, history and audit commit together for creation, approval, settlement and refund transitions. No card data or provider secret is stored in API responses.
- `PAYMENTS_PRODUCTION_ENABLED=false` is the default. Production cannot use the fake provider. Paystack activation requires the explicit gate and secret/merchant context configuration. Production checkout return URLs must match a configured allowed CORS origin.

## Fixtures, migrations, and forward-fix

The integration suite uses labelled synthetic customers, manager, owner, future booking holds and a fake provider. Its provider state is controlled independently of webhook payloads. The Postman M05 automated folder starts from a newly created development booking; it does not claim fake settlement or Paystack sandbox coverage. The manual M05 folder uses local role-token placeholders and a verified paid fixture.

Migration 005 applied locally to development as batch 5 and to a fresh guarded test database as migration 5 in batch 1. Before a production migration, take and verify a backup, review trigger/lock behavior on the target MySQL dataset, and use separate migration/runtime credentials. Never edit migration 005 after application; use a forward-fix migration. The down migration is for isolated local/test recreation only and is not a financial-history rollback plan.

## Decisions, deviations, and remaining risks

- D-009/D-010 record the provisional Paystack boundary, disabled production gate and unknown-outcome handling. B-001 and B-002 remain unresolved. Every discount/refund requires owner approval while numeric thresholds and refund rules are unapproved.
- A Ghana Paystack Test Mode checkout and paid state are visible in the 7 December manual recording. A processed GHS 10.00 partial refund and successful GHS 550.00 full refund are confirmed by provider lookups and matching backend states. A subsequent Paystack webhook POST returned 200 through ngrok. Final merchant/settlement approval remains unverified. The Paystack adapter follows [Paystack payment verification](https://paystack.com/docs/payments/verify-payments/), [webhooks](https://paystack.com/docs/payments/webhooks/) and [refund reference lookup](https://paystack.com/docs/payments/refunds/); local fake tests do not validate those provider behaviors.
- Unknown refunds remain reserved against the cap pending provider lookup or operations review. No uncertain refund is automatically retried.
- M05 does not authorize production migrations, live funds, customer messages or a release.

## Postman and documentation

OpenAPI 0.5 documents M05 routes, role rules and error states. The secret-free Postman collection adds executable local fake checkout and invalid-signature checks plus manual approval/refund samples. The 12-request M05 smoke sequence passed 20 assertions; parts of the manual flow are visible in the later recording, without a full manual assertion count. The earlier M01-M04 smoke suite passed 21 requests and 40 assertions. Follow [Paystack test-mode setup](../paystack-sandbox-setup.md) for the remaining gateway evidence.

## Next milestone prompt

The complete prompt below is copied from `docs/prompts/M06.md`. M06 has not started.

## M06 Cleaner attendance checklists and photo evidence

Effort: 6â€“8 developer days. Status: NOT STARTED. PRD mapping: 4.3, 4.9.

Deliverables: Implement assigned-job views, check-in/out, append-only attendance events, geofence/accuracy checks, exception review and service-specific checklist versions. Reject client authority over recorded event time; offline reports record capture metadata separately from receipt time and require policy-based review. Implement private photo upload intents and verified upload completion, consent records, content validation, upload quotas, hashes and authorized expiring download URLs. Completion requires approved attendance, checklist and before/after evidence, or an explicit audited exception.

Acceptance and verification: Wrong cleaner, remote coordinates, low accuracy, duplicate check-ins and impossible checkout sequences fail safely. Attendance originals cannot be overwritten. Out-of-order/offline and clock manipulation are tested. No consent means no upload. Test oversized/invalid files, object-path tampering and cross-customer downloads. Unverified uploads do not count as job evidence; EXIF is not treated as trustworthy proof.

Postman samples:
- POST /api/v1/jobs/{{jobId}}/attendance/check-in; role: cleaner; expected 201. Body: `{"latitude": 5.6037, "longitude": -0.187, "accuracyMeters": 15}`
- POST /api/v1/jobs/{{jobId}}/photos/upload-intents; role: cleaner; expected 201. Body: `{"kind": "before", "contentType": "image/jpeg", "sizeBytes": 120000, "consentId": "{{consentId}}"}`
- POST /api/v1/jobs/{{jobId}}/attendance/check-out; role: cleaner; expected 201. Body: `{"latitude": 5.6037, "longitude": -0.187, "accuracyMeters": 15}`

Codex prompt:

Read AGENTS.md, docs/PRD.docx, docs/backend-milestones.md and previous milestone reports. Inspect the repository and verify prerequisite milestones; do not overwrite unrelated work. Implement only this milestone in a modular Node.js/Express/TypeScript/MySQL backend. Follow the PRD, server-side permissions, transactional audit and real-database testing rules. Use local/test adapters when external setup is pending and record those limits. Run applicable lint, typecheck, build, Mocha unit/API/MySQL integration tests and prerequisite regressions; fix failures. Update OpenAPI and the Postman collection with positive and negative cases, fixtures and expected responses. Execute available Postman smoke tests and distinguish them from manual samples. Write docs/milestones/M06-summary.md and M06-test-report.md with commands, actual counts, failures, skipped/blocked checks, migration notes and acceptance evidence. Never invent passing tests. Finish with a concise milestone summary and the complete next-milestone prompt; do not implement the next milestone without a new instruction.

Active milestone: M06 Cleaner attendance checklists and photo evidence.
Prerequisite: M05 technically verified, or explicitly record prerequisite blockers.
Deliver: Implement assigned-job views, check-in/out, append-only attendance events, geofence/accuracy checks, exception review and service-specific checklist versions. Reject client authority over recorded event time; offline reports record capture metadata separately from receipt time and require policy-based review. Implement private photo upload intents and verified upload completion, consent records, content validation, upload quotas, hashes and authorized expiring download URLs. Completion requires approved attendance, checklist and before/after evidence, or an explicit audited exception.
Acceptance and tests: Wrong cleaner, remote coordinates, low accuracy, duplicate check-ins and impossible checkout sequences fail safely. Attendance originals cannot be overwritten. Out-of-order/offline and clock manipulation are tested. No consent means no upload. Test oversized/invalid files, object-path tampering and cross-customer downloads. Unverified uploads do not count as job evidence; EXIF is not treated as trustworthy proof.
Next prompt: return the complete prompt from docs/prompts/M07.md.

## F06 local checkout return URL follow-up (16 December 2026)

The frontend's local `http://localhost:5173` callback was rejected by M05 checkout validation even though that origin was configured for CORS. The payment route now accepts a nonproduction HTTP localhost/127.0.0.1 return URL only when its exact origin is configured in `CORS_ORIGINS`. Production still requires HTTPS and an exact configured origin. This changes no payment verification, gateway, webhook, migration, or production activation gate. See D-020 and the M05 test report follow-up. The client authorized this backend source change for frontend F06 integration.
