# AGENTS.md

## Project authority and scope

Build only the requested milestone for the Ahoden Elite Clean backend. Read docs/PRD.docx, docs/backend-milestones.md, docs/decisions.md and prior milestone reports before changes. Inspect existing code and git status; preserve unrelated changes. Follow direct user instructions first. A planning document or sample is not evidence of completed implementation. Resolve contradictions explicitly, without inventing client approval.

Use Node.js, Express, Socket.IO and MySQL; TypeScript strict mode is the preferred backend implementation. XAMPP is local only and may contain MariaDB: test production MySQL compatibility. Backend tests use Mocha, Chai, Supertest and socket.io-client where relevant. Keep Jest for future frontend work. Do not replace the stack, add native apps, salary payments or microservices without a scope instruction.

## Work cycle

1. Identify active milestone, dependency gates, acceptance criteria and affected PRD sections.
2. Inspect repository instructions and existing conventions. Produce a short implementation plan and update docs/decisions.md for technical choices and business blockers.
3. Implement a coherent vertical slice with migration, validation, authorization, transaction boundaries and tests. Keep routes thin; put domain rules in services and persistence in repositories. Add adapters for external services.
4. Run required checks, inspect failures, fix causes and rerun affected checks. Run cumulative critical regressions; never weaken assertions to manufacture success.
5. Update OpenAPI, examples, fixtures, Postman collection/environment templates, README and migration notes.
6. Write docs/milestones/Mxx-summary.md and Mxx-test-report.md. Give the user completion status, evidence and the entire next milestone prompt. Do not start it automatically.

## Invariants

- Every protected API and Socket.IO action enforces role, resource ownership and field visibility on the server. Never trust client role, user ID, amount, payment status, attendance time or room name.
- Customer registration is customer-only; staff provisioning/role changes are owner controlled. Owner bootstrap is one-time and audited. Revoke sessions on disable/role changes; protect owner/admin accounts with MFA.
- Hash passwords and stored refresh/reset credentials; use short-lived access tokens and rotating sessions. Document cookie/CSRF/CORS settings; do not expose secrets in JSON, URLs, logs, examples or commits.
- Store currency and integer minor-unit money. Use exact SQL decimals for stock quantities and approved rounding. UTC storage; Africa/Accra business reporting. Snapshot quote/price/policy versions.
- Model booking, job and payment state transitions explicitly. Persist idempotency keys with payload hashes and uniqueness rules. Use transactions/locking for capacity, assignment, refunds and stock. Test concurrent requests.
- Persist sensitive changes and audit events in one transaction. Runtime DB user cannot update/delete audits. Original feedback and attendance are preserved; amendments and stock corrections create additional records. Technical admins are not automatic business owners.
- Only verified provider data can mark payment successful. Validate raw-body signature and match amount, currency, reference and merchant. Persist inbox/outbox, suppress duplicates and reconcile unknown outcomes. Never retry uncertain external money operations blindly.
- Private photos require consent, safe content/size validation, object ownership, verified upload completion and expiring authorized access. Do not log photo URLs or customer access notes. GPS and client image metadata are evidence, not fraud-proof.
- Durable DB commits precede Socket.IO emission. Authenticate connections and server-owned rooms; handle expiry/revocation and reconnect via REST. Realtime delivery is not the record of truth.
- Background notifications/reports must tolerate retries and duplicates. Failed notifications cannot undo bookings. Never send messages to real customers during tests.

## Database and migration discipline

Choose one migration tool in M01 and record an ADR. Migrations are reviewed, versioned and reproducible; do not modify previously applied migrations to change history. Use separate development, test, staging and production databases and credentials. Integration tests use real MySQL with deterministic fixtures and bounded cleanup; never run reset/drop/truncate against an unverified database. Keep schema constraints and indexes aligned with invariants. Document data migrations, backup prerequisites and rollback/forward-fix behavior. Do not claim MariaDB-only tests verify MySQL.

## Verification gate

Establish executable scripts in M01: lint, typecheck, build, test:unit, test:integration and test:api. Add test:realtime and test:postman when applicable. Pin supported runtime/dependencies and commit lockfiles. CI runs applicable scripts and migrations against a clean database. Unit tests alone cannot verify SQL, payment providers or authorization. Include successful, invalid, forbidden, cross-resource, duplicate, concurrency and dependency-failure cases where relevant.

Record exact commands, exit codes, versions, pass/fail/skip counts, evidence and environment. Never claim checks ran if unavailable. Mark BLOCKED or IMPLEMENTED WITH BLOCKED VERIFICATION when MySQL, credentials, network or provider setup prevents required checks. Fake adapter tests, sandbox tests and production checks are distinct. VERIFIED requires all technical acceptance criteria, including prerequisite regression, to pass. It does not imply client acceptance or permission to launch.

## Milestone output contract

Each milestone supplies:

- Implementation summary and acceptance-criterion mapping with evidence.
- Actual test report; commands, counts, failures/fixes and skipped/blocked checks.
- OpenAPI and Postman updates with fixtures, role credentials as local placeholders, request bodies, expected statuses, assertions and negative cases. Keep exports secret-free.
- Migration/setup notes and remaining business/provider decisions.
- Next milestone prompt copied in full from docs/prompts after aligning it with actual completed work.

Use docs/templates/milestone-report.md as the report template. Keep milestone status in docs/backend-milestones.md current. Status values: NOT STARTED, IN PROGRESS, BLOCKED, IMPLEMENTED WITH BLOCKED VERIFICATION, VERIFIED. Report partial completion honestly.

## Autonomy boundaries

Proceed with reversible repository implementation and isolated local tests within the active milestone. Do not ask about routine technical choices already delegated. Use labelled nonproduction fixtures while business rules are pending. Obtain missing decisions before enabling their production behavior. No production migrations, live funds, external customer notifications, infrastructure purchases or production deployment unless explicitly authorized for that action. Do not commit or push changes unless instructed or required by the repository workflow. Do not spawn agents unless explicitly requested. Finish the active milestone before yielding; if blocked, complete independent work and report the exact blocker.

## Git and GitHub Development Workflow

All backend development must follow a milestone-based Git workflow.

### Branch Management

- The `main` branch represents reviewed and accepted work.
- Each milestone must be developed on a separate feature branch.
- Branch naming convention: `feature/B01-backend-foundation`, `feature/B02-authentication`, etc.
- Never push unfinished milestone changes directly to `main`.

### Commit Standards

Use clear, descriptive conventional commits.

Examples:

- `chore: configure Express and TypeScript`
- `feat: implement database connection`
- `test: add health endpoint integration tests`
- `docs: update B01 milestone summary`
- `fix: resolve database migration error`

### GitHub Push Requirements

- Make small commits after completing meaningful tasks.
- Push the current feature branch to GitHub after successful local verification.
- Never commit `.env`, API keys, database passwords or other secrets.
- Never force-push or overwrite remote changes without explicit approval.
- Do not automatically merge a feature branch into `main`.

### Milestone Completion

At the end of each milestone:

1. Run lint, type checking and relevant automated tests.
2. Generate the milestone summary and actual test results.
3. Update the Postman collection and API documentation.
4. Update the milestone tracker and AGENTS.md.
5. Commit the completed milestone work.
6. Push the feature branch to GitHub.
7. Provide a pull request description with changes, tests, risks and remaining issues.
8. Wait for explicit milestone approval before merging or starting the next milestone.

### Safety Rules

Before performing Git operations, inspect the current branch, working tree and remote configuration. Preserve unrelated changes. Never automatically delete branches, discard uncommitted work or force-push.

## Repository milestone state

- M01 is `VERIFIED` on `feature/B01-backend-foundation`: local XAMPP MariaDB verification and production-equivalent MySQL 8.4 GitHub Actions run 38275026817 passed.
- M02 is `VERIFIED` and client-accepted on `feature/B02-authentication`: local XAMPP MariaDB verification and production-equivalent MySQL 8.4 GitHub Actions run 38286262505 passed.
- M03 is `VERIFIED`, client-accepted, and merged into `main` from `feature/B03-service-catalogue-quotes-availability`: local XAMPP MariaDB verification and production-equivalent MySQL 8.4 GitHub Actions run 41837641969 passed. M04 is `VERIFIED` and client-accepted on 3 December 2026 on `feature/B04-bookings-scheduling-job-assignment`: local XAMPP MariaDB verification and production-equivalent MySQL 8.4 GitHub Actions run 41858205596 passed. M04 is not merged.
- M05 is `IMPLEMENTED WITH BLOCKED VERIFICATION` and client-approved on 7 December 2026 with deferred Paystack sandbox checks, on `feature/B05-payments-reconciliation-financial-approvals`. Local fake adapter, MariaDB integration, Postman smoke checks and MySQL 8.4 GitHub Actions run 47870521148 for the current M05 fixes pass. A manual recording shows successful GHS MoMo payment; later Paystack evidence confirms a processed GHS 10.00 partial refund and a successful GHS 550.00 full refund, and local reconciliation now completes both after a reference-matching fix. A subsequent Paystack webhook POST returned 200 through ngrok after a dual-header verifier fix. Sandbox card, decline, and abandoned-payment scenarios lack recorded manual evidence. The production gateway/merchant decision remains pending; production payments remain disabled.
- M06 is `IMPLEMENTED WITH BLOCKED VERIFICATION` and client-approved on 10 December 2026 after user-reported manual Postman testing, on `feature/B06-cleaner-attendance-checklists-photo-evidence`. Local MariaDB migration and M06 attendance, checklist, photo, and completion integration checks pass; MySQL 8.4 GitHub Actions run 47887092885 passed. External private storage-provider verification and GPS/offline/consent-retention policies remain pending. Production M06 routes remain disabled. M05 remains a technically blocked prerequisite. Do not start M07 without a new instruction.
- M07 was started by direct instruction on 10 December 2026 and client-approved on 12 December 2026 on `feature/B07-working-hours-reviews-payroll-exports`. It is `IMPLEMENTED WITH BLOCKED VERIFICATION`: local MariaDB checks and MySQL 8.4 GitHub Actions runs 48539794538 and 48951816949 passed; M06 provider verification and production business policy decisions remain pending. No complete manual Postman result log was supplied. Production M07 routes are disabled. Do not start M08 without a new instruction.
- M08 is `IMPLEMENTED WITH BLOCKED VERIFICATION` and client-approved on 12 December 2026 on `feature/B08-ratings-complaints-reclean-workflows`: local MariaDB migration and feedback integration checks and MySQL 8.4 GitHub Actions run 48956795138 passed. M07 remains a blocked prerequisite; M08 production eligibility/notification policies and external delivery remain pending. No complete M08 manual Postman result log was supplied. Production M08 routes are disabled. Do not start M09 without a new instruction.
- M09 was started by direct instruction and client-approved on 12 December 2026 on `feature/B09-inventory-equipment-consumption-controls`. It is `IMPLEMENTED WITH BLOCKED VERIFICATION`: local MariaDB migration and inventory integration checks and MySQL 8.4 GitHub Actions runs 48968014935 and 48968386176 passed. M08 remains a blocked prerequisite; approved stock/equipment policy and a complete manual M09 Postman result log remain pending. Production M09 routes are disabled. Do not start M10 without a new instruction.
- M10 was started by direct instruction on 12 December 2026 and client-approved on 13 December 2026 on `feature/B10-owner-reports-notifications-realtime`. It is `IMPLEMENTED WITH BLOCKED VERIFICATION`: MySQL 8.4 GitHub Actions runs 49028133993, 49028987238 and 49029435587 and local MariaDB checks passed. The client approved manager status counts only, owner-only in-app reports, current PDF fields and export columns, and eight-month retention for both PDFs and weekly summaries. M09 prerequisite remains pending; M11 implements retention locally but production lifecycle verification is open. The client chose to leave external delivery disabled and provider undecided. Production M10 routes and worker are disabled. Client acceptance does not authorize production activation, deployment or merging.
- M11 was started by direct instruction on 13 December 2026 and client-approved on 13 December 2026 on `feature/B11-release-hardening-recovery-handover`. It is `IMPLEMENTED WITH BLOCKED VERIFICATION`: local MariaDB cumulative integration passed with 12 migrations, report/expired-grant retention and owner audit access; current npm audit has zero critical/high findings after transitive remediation. MySQL 8.4 run 49127471030 passed fresh/upgrade migration, isolated restore, runtime audit-grant denial and Postman M01–M05/M11 smoke. No staging environment exists for load or encrypted-backup/RPO/RTO drills. Complete provider/UAT journey and M10 prerequisite remain open. Client acceptance does not authorize production activation, live payments, deployment, merging, or frontend implementation.
- M12 was started by direct instruction and client-approved on 15 December 2026 on `feature/B12-customer-self-service`. It is `IMPLEMENTED WITH BLOCKED VERIFICATION`: local MariaDB checks and MySQL 8.4 GitHub Actions run 49638464536 passed. Live email provider delivery, complete manual M12 Postman evidence and the M11 prerequisite remain open. Production contact and external customer email are disabled. Client acceptance does not authorize merging, deployment, or production activation. Do not start another milestone without a new instruction.

F06 integration convention: For hosted checkout, nonproduction HTTP localhost/127.0.0.1 return URLs require an exact origin in `CORS_ORIGINS`; production return URLs require HTTPS and an exact configured origin. A browser return never verifies payment.
