# M08 test report

## Status and environment

- **IMPLEMENTED WITH BLOCKED VERIFICATION**; client-approved on 12 December 2026, Africa/Lagos. Local Windows PowerShell, guarded XAMPP MariaDB test database. GitHub Actions run 48956795138 verified the committed M08 branch on MySQL 8.4.

## Verification

| Exact command | Exit | Result | Environment |
| --- | ---: | --- | --- |
| `npm run lint` | 0 | 0 errors after fixes | Local |
| `npm run typecheck` | 0 | Strict TypeScript pass before final test assertion edit; integration build also passed after edit | Local |
| `npm run build` | 0 | Build pass before final test assertion edit; integration build also passed after edit | Local |
| `npm run test:unit` | 0 | 38 pass, 0 fail, 0 skip | Local |
| `npm run test:api` | 0 | 12 pass, 0 fail, 0 skip | Local |
| `npm run test:integration` | 0 | 52 pass, 0 fail, 0 skip; nine fresh migrations and M02–M07 regressions | XAMPP MariaDB |
| `postman collection lint postman/Ahoden_Backend.postman_collection.json` | 0 | No issues | Local CLI |
| `postman environment lint postman/Ahoden_Local.environment.json --fail-severity warning` | 0 | No issues | Local CLI |
| `postman spec lint openapi/openapi.yaml` | 0 | No local issues; remote governance fetch unavailable | Local CLI |
| `npm run test:postman -- --env-var baseUrl=http://127.0.0.1:3004 --no-report-events` | 0 | Existing M01–M04 smoke folder passed; final counts not captured from truncated output | Local API + MariaDB |
| M08 Postman manual folder | Not run | Requires local completed-job fixture and role tokens; samples only | Manual |
| `gh run watch 48956795138 --exit-status` | 0 | `backend-ci` verify job passed: lint, typecheck, build, unit, API, nine migrations, integration and existing Postman smoke | Ubuntu + MySQL 8.4 |

## Failures fixed and blocked checks

- Initial typecheck found an unused service property and a typed Knex `where` overload; fixed. Initial lint found unsafe `any` in a test; fixed. OpenAPI lint found three unquoted descriptions containing commas; fixed. A later integration build found an alert-row type cast; fixed. The final integration rerun passed 52 cases.
- M07 prerequisite verification remains blocked by M06 provider/policy gates. MySQL 8.4 CI passed, while approved re-clean policy, external notification delivery and full manual Postman flow are still blocked or unavailable. No production activation or customer messaging occurred.
- The user reported M08 approval without a complete manual Postman request-by-request result log. A local development job completion and a customer `GET /jobs/:jobId` returning expected `403` were observed during troubleshooting; these are not counted as the M08 manual test folder.

## Fixtures, migrations and limits

- SQL integration covers invalid score, foreign job, incomplete job, duplicate rating, original text preservation, manager resolution/audit, forbidden API mutation, DB trigger mutation rejection, owner alert visibility, simulated failure visibility, and exact local deadline boundaries. Failed notification delivery is simulated by setting a local test row to `failed`; no provider adapter was exercised.
- Test reset is guarded and limited to the named test database. Migrations 008–009 are versioned; review backup and forward-fix strategy before deployment. MySQL 8.4 CI passed separately from the local MariaDB run.
