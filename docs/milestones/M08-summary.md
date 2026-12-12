# M08 ratings, complaints and re-clean workflows

## Status and scope

- Status: **IMPLEMENTED WITH BLOCKED VERIFICATION**; client-approved on 12 December 2026. Approval accepts the milestone handoff, not production policy or launch. PRD §4.5. M07 remains a blocked technical prerequisite because its M06 provider and production policy gates remain open. Local M08 checks and production-equivalent MySQL 8.4 GitHub Actions run 48956795138 passed; external alert delivery was not verified.
- Branch: `feature/B08-ratings-complaints-reclean-workflows`. Unrelated pre-existing changes in README, decisions, package, connection, server, scripts and tests were preserved.

## Acceptance evidence

| Criterion | Evidence | Result |
| --- | --- | --- |
| Completed owned job and valid score | M08 routes, service and `tests/integration/feedback.test.ts` against real MariaDB | Pass locally |
| Duplicate/invalid/foreign/incomplete rating | Unique `(job_id, kind)` and HTTP integration cases | Pass locally |
| Re-clean deadline boundaries | Injected clock at exactly 24h and 24h + 1ms | Pass locally; policy not approved |
| Original submissions preserved; manager notes separate | Database update/delete triggers, absent mutation routes, audited note transaction, SQL/HTTP tests | Pass locally |
| Owner sees low rating and complaints | Per-active-owner alert queue joined to original feedback; owner-only listing | Low-rating SQL/API case passes; complaint queue follows same branch, no dedicated assertion |
| Alerts durable, deduplicated, failures visible | Queue insert shares feedback transaction, unique alert key, status/attempt/error columns and owner API; test simulates failure state in DB | Queue/visibility locally verified; external delivery blocked |

## Implementation and API/schema changes

- Migration 008 adds completion timestamp, append-only `job_feedback` and `job_feedback_notes`, and `feedback_alerts`. Migration 009 backfills pre-M08 completed jobs from last job update as a documented proxy. New transitions persist exact server completion time.
- Customer `POST /jobs/:jobId/ratings`, `/complaints`, `/reclean-requests`; authenticated `GET /feedback/:feedbackId`; manager/owner `POST /feedback/:feedbackId/notes`; owner `GET /feedback/alerts`.
- One submission of each kind is permitted per job in the local fixture. Low rating is 1–2. Alerts are queued for each active owner; no external messaging worker is active. All M08 production routes return 503.
- OpenAPI, the M08 Postman manual folder, environment placeholder and README were updated.

## Fixtures, migrations, and rollback/forward-fix

- The guarded test reset applied nine migrations to `ahoden_elite_clean_test`. M08 integration inserts labelled accounts and owned completed/pending jobs. No production migration ran.
- Before any production migration, take and verify a backup. Backfilling existing completion times from `jobs.updated_at` is approximate and needs business review. Migration 009 intentionally has no destructive down action. Rolling back 008 would erase feedback; use a reviewed forward fix once data exists.

## Decisions, deviations, and remaining risks

- D-013 is a **nonproduction** 24-hour inclusive deadline from the server completion instant. B-001/B-007 require approved eligibility, exclusions, precise timing, multiplicity and escalation. B-005 requires messaging channel/provider selection. No customer notification was sent.
- Queue status permits delivery-failure visibility, but there is no configured delivery adapter or retry worker. This prevents a claim that external notifications work. MySQL 8.4 CI run 48956795138 passed the committed M08 branch.

## Next milestone prompt

The complete M09 prompt is in `docs/prompts/M09.md` and is reproduced in the handoff. Do not start M09 without new instruction.
