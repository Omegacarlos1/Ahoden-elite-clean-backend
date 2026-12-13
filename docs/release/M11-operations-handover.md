# M11 operations and frontend handover (draft; nonproduction)

## Release gates and staging procedure

M10 and its M09 prerequisite remain `IMPLEMENTED WITH BLOCKED VERIFICATION`. Production feature gates, payment activation, and external delivery stay off. The client must approve hosting/domain, merchant, operational policies, photo lifecycle, load targets, acceptance representative, and support ownership before release.

1. Provision separate MySQL 8.4 staging and production databases and distinct migration/runtime principals. Grant runtime only required table access; deny `UPDATE` and `DELETE` on `audit_events`, and verify both database grants and the append-only triggers with the runtime principal.
2. Put TLS at a trusted proxy; redirect HTTP to HTTPS, enable HSTS only after domain/TLS checks, restrict proxy-to-app traffic, and use a private database network. Set exact CORS origins. Store signing, MFA-encryption, database, provider, and bootstrap secrets in a managed secret store with restricted access and rotation records. Never place secrets in Git, Postman exports, query strings, or logs.
3. Take and verify an encrypted backup before migration. Restore it into an isolated MySQL 8.4 database using a separate credential. Check table counts, key financial ledger totals, audit counts, and representative document/photo hashes. Record dump and restore commands, elapsed time, hashes, and RPO/RTO results. No isolated restore has yet been performed for M11.
4. Apply migrations with the migration principal to a staging copy of real schema/data, compare `knex_migrations`, then run fresh setup on an empty staging database. Review DDL lock and disk impact before scheduling production migration. Preserve migration history; repair failures with reviewed forward-fix migrations. Production rollback should restore a pre-migration backup only after assessing writes since backup and payment/reconciliation state.
5. Run `/health` for process liveness and `/ready` for database readiness through TLS. Monitor 5xx, p95/p99 latency, ready failures, process restarts, SQL pool saturation, disk, backup age, payment reconciliation lag, dead outbox rows, and report generation failures. Alert the named operator and retain request IDs with redacted logs.
6. Deployment requires client release sign-off, UAT evidence, approved runbook owner and rollback window. Never run live payment calls or external customer messages during verification.

## Incident procedure

For sustained readiness failures, stop traffic at the proxy, check DB connectivity and recent migrations, and preserve request IDs and logs. For payment uncertainty, stop new checkout/refund operations, inspect persisted attempts and provider reference with authorized personnel, then reconcile using verified provider data. Do not replay an uncertain money operation. For suspected private-file exposure, revoke grants and credentials, preserve audit evidence, investigate affected object IDs and access logs, and follow the client-approved notification process. Record incident start, owner, timeline, impact, remediation, and follow-up.

## Retention and private files

`node dist/scripts/database/enforce-retention.js` performs one bounded nonproduction batch after build and configuration. Schedule only after production gate approval; repeat until a zero-count batch and alert on failure. It removes report requests and weekly summary outbox rows older than eight calendar months, with an aggregate append-only audit event in the same transaction. Backups may contain older copies until the separately approved backup retention window expires.

Photo retention and consent withdrawal/deletion policy are still B-003. The local DB photo store and its append-only triggers prevent silent deletion; a reviewed storage adapter, deletion record/tombstone design, policy, and provider test are required before enabling production photos. Download grants expire after 60 seconds and require current authorization. No production private-file purge is claimed.

## Staging workload and targets to agree

Use seeded, synthetic customers and staff only. Proposed workload for approval: 10 concurrent customers for catalogue, quote, booking history and owned booking reads; 2 managers for job queues; 1 owner for dashboard and weekly summaries; payment provider stub only. Ramp for five minutes, hold for fifteen, then cool down. Record request mix, data volume, p50/p95/p99, error rate, SQL pool occupancy and machine size. Proposed targets for client review: p95 under 750 ms for reads, p95 under 1500 ms for writes, fewer than 1% unexpected errors. These are proposals, not agreed targets or a completed load test.

## Frontend API handover and UAT

Use `openapi/openapi.yaml` and `postman/Ahoden_Backend.postman_collection.json` for implemented contracts. API base is `/api/v1`; health and readiness are root paths. Access tokens belong in Authorization headers. Refresh uses an opaque cookie and CSRF header. Handle 401 by refreshing once, then login; treat 403 as forbidden and 404 as concealed resource. Use request IDs in support reports. Server returns amounts in integer GHS minor units and business dates in Africa/Accra; never calculate booking prices or payment success in the browser. Socket.IO is a hint; reload REST state after reconnect.

Client UAT script: (1) customer registers, logs in, creates address/quote/booking and sees pending payment; (2) approved sandbox payment returns verified settlement and paid booking; (3) manager assigns a paid job; (4) cleaner records attendance, checklist and consented photos; (5) customer views own job evidence and submits feedback; (6) owner inspects dashboard, report and audit evidence; (7) repeat key reads/actions as the wrong role and another customer; (8) exercise cancellations, refunds, duplicate requests, expired sessions, unavailable database and provider uncertainty. Capture request/response status, actor, fixture ID, expected result and screenshot or CLI log for each step. Sandbox and live checks must be recorded separately. Frontend implementation and full website acceptance are outside this handover.
