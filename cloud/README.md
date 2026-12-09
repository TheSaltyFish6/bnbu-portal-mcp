# BNBU Campus Cloud v19

Sites Worker port of bnbu-portal-mcp (MIT). Upstream authentication source:
`genshinkleenahida/bnbu-portal-mcp` v0.2.1,
`1e844531c3be720b87efb7a544f6784b3b4f87c9`, PR #5.
The Worker preserves the existing 20-tool interface. Deploy into the existing
owner-private Site, App and plugin; do not recreate identities or schedules.

## Build and test

Node 24 or later is used for the test suite (its persistence tests use node:sqlite).
Production has no Node dependencies: `scripts/build.mjs` emits one Worker module.

```sh
HOSTING_MANIFEST=.openai/hosting.example.json npm run build
npm test
npm run validate
```

For deployment, retain the existing `.openai/hosting.json` privately and run
`npm run build` without the example override. Preserve all existing manifest
fields, storage bindings, secrets, OAuth configuration and access policy. Package
`.openai/hosting.json`, `dist/server/index.js` and `package.json` with those paths
in the archive. Save and privately deploy through the existing Sites project.
Keep the prior saved Site version and source commit for rollback. Deploying a
prior version is additive: never drop existing mail or session tables.

## Secrets and storage

- `ISPACE_USERNAME`, `ISPACE_PASSWORD`: normal Moodle form credentials; also used
  by existing MIS/OA SSO. These server secrets allow cloud cold-start login.
- `ISPACE_TOKEN`: optional legacy Moodle Mobile/REST compatibility. Authorization
  refusal selects normal web authentication; do not request administrator access.
- `EXMAIL_USER`, `EXMAIL_PASSWORD`: the actual school address and ActiveSync
  credentials. Never return the password or permit a caller to override From.
- `DB`: existing D1 binding. Mail tables are defined by the original Drizzle
  migration. `ispace_sessions` is created additively on demand; payloads are
  AES-GCM encrypted with a domain-separated key derived from the existing
  credentials. Account keys are hashed. Changing credentials invalidates reuse.
- `BUCKET`: existing R2 storage for staged mail attachments and frozen MIME.

Do not commit a real `.env`, hosting manifest, cookie, sesskey, token, grade,
attendance record, exam seat, email content, source-repository credential or log.
The login lease lasts at most three minutes; failed login starts a one-minute
cooldown, rising to thirty minutes. Each read can reauthenticate and replay once.
Session cookies are reused until invalidated by the server or their cookie
expiry. MFA, CAPTCHA or an incompatible login form produces an explicit error;
no bypass is implemented. Requests and redirects stay on authorized school
origins; course/module membership checks remain enforced.

## Tool contract

Read [`TOOL_GUIDE.md`](TOOL_GUIDE.md) before monitoring or using the tools from an
assistant. Tool names and input schemas remain compatible with v18. Successful
partial results retain `complete=false` and errors. An empty result is valid only
within the stated coverage and after successful authentication and parsing.

`POST /api/v19/session-check` tests real reads in an isolated cookie jar. It
simulates expired cookies locally without logging out the production account,
then verifies persistent state with a fresh memory manager. It performs two
normal logins, so run only as deliberate acceptance, not on a timer.
`POST /api/v19/query` performs owner-private campus read diagnostics.
Long-duration unattended operation must be observed over time; short tests do
not establish weeks or months of reliability. A fresh Worker deployment and a
fresh memory manager exercise different portions of cold-start behavior.
