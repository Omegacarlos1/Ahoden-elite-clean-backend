# M09 inventory, equipment and consumption controls

## Status and scope

- **IMPLEMENTED WITH BLOCKED VERIFICATION**; client-approved on 12 December 2026 on `feature/B09-inventory-equipment-consumption-controls`. Approval accepts the milestone handoff; it does not approve production stock policy, activation, deployment or M10. PRD §4.7.
- M08 is client-approved but still `IMPLEMENTED WITH BLOCKED VERIFICATION`: its M07 prerequisite and production policy/provider gates remain open. M09 production routes return 503. MySQL 8.4 GitHub Actions run 48968014935 passed M09 migration and regressions.
- Unrelated pre-existing changes in README, decisions, package, connection, server, scripts, tests and `.vscode` were preserved. Only M09 additions to shared files belong to this milestone.

## Acceptance evidence

| Criterion | Evidence | Result |
| --- | --- | --- |
| Supply items, exact units and stock ledger | Migration 010; `InventoryService`; item, receipt, usage and balance routes | Passed local MariaDB |
| Concurrent use cannot overspend | Item row `FOR UPDATE`, ledger sum and parallel Supertest requests | One 201, one 409 |
| Negative quantity, unit mismatch, duplicate movement, unauthorized adjustment | Zod/API and persisted key tests | Passed local MariaDB |
| Failed transaction rollback | Rejected overspend leaves balance and audit count unchanged | Passed local MariaDB |
| Corrections preserve original | Owner-only adjustment/reversal, one-reversal unique constraint, update/delete triggers | Passed local MariaDB |
| Equipment active assignment conflict and issue ownership | Equipment row lock, unique active key, concurrent assignments and cleaner assignment check | Passed local MariaDB |
| Low-stock and unusual-use alerts | Per-item thresholds, unique open keys, replenishment resolution and repeated unusual-use test | Passed local MariaDB |
| Consumption by service/job volume and units | Group by immutable initial quote service and bedrooms, item unit, distinct jobs | Passed local MariaDB; business baseline pending |

## Implementation and API/schema changes

- Migration `202612120010_inventory` adds `supply_items`, append-only `stock_movements`, `stock_alerts`, `equipment`, `equipment_assignments` and append-only `equipment_issue_reports`.
- Routes: `POST /inventory/items`, `/inventory/receipts`, `/inventory/adjustments`, `/inventory/reversals`, `GET /inventory/items/:itemId/balance`, `/inventory/alerts`, `/inventory/consumption-comparison`, `POST /jobs/:jobId/supply-usage`, `POST /equipment`, `/equipment/:equipmentId/assignments`, `/return`, and `/issue-reports`.
- Stock quantity is a decimal string up to three places. Movement and audit rows commit in one SQL transaction; balances are derived from the ledger under an item row lock. The key is unique per actor and a same-body retry returns 200. Equipment has one active assignment enforced by a unique nullable key.
- Comparison groups by immutable initial quote service, bedroom count and supply unit. It reports distinct jobs and total quantity. No normalized per-bedroom benchmark exists until B-008 is approved.

## Fixtures, migrations, and rollback/forward-fix

- The guarded `ahoden_elite_clean_test` reset applied ten migrations. The M09 integration suite inserts labelled local users, a started assigned job, a supply item and equipment. No production migration ran.
- Take and verify a backup before any non-test migration. No data backfill is required. Migration 010 has a development rollback; dropping tables after real stock/equipment records exist would erase history. Use a reviewed forward fix in deployed environments.

## Decisions, deviations, and remaining risks

- D-014 records local units, thresholds, alert rules and permissions. B-008 requires client decisions on actual stock units, thresholds, volume baseline, custody and escalation. No external notifications are sent; alerts remain in the database.
- The Postman M09 folder is a manual fixture because it requires role tokens, a stocked item, active assigned job and assigned equipment. The user shared partial manual responses while preparing an eligible job; no complete request-by-request result log or counts were supplied. The existing M01–M04 smoke folder passed separately.
- MySQL 8.4 M09 CI passed; the blocked M08 prerequisite remains open. Client acceptance does not change the technical status or authorize production use.

## Next milestone prompt

See `docs/prompts/M10.md`; the complete text is included in the handoff. Do not begin M10 without a new instruction.
