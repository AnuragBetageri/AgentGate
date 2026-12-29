# AgentGate

AgentGate is a policy and audit gateway for company AI agents that use MCP tools.

## Requirements

- Node.js 24.21.0 (`nvm use`)
- pnpm 12.30.1 (`corepack enable`)
- Docker with Compose, for PostgreSQL and integration tests (Docker Desktop, OrbStack, Colima or similar)

### Docker on macOS without Docker Desktop

[Colima](https://github.com/abiosoft/colima) is a free, headless Docker runtime:

```sh
brew install colima docker docker-compose docker-buildx
colima start --cpu 4 --memory 4
```

Add `"cliPluginsExtraDirs": ["/opt/homebrew/lib/docker/cli-plugins"]` to `~/.docker/config.json`
so `docker compose` finds the Homebrew plugins. The integration tests locate Colima's socket
on their own, so `DOCKER_HOST` does not need to be set.

## Local development

```sh
pnpm install --frozen-lockfile
cp .env.example .env
docker compose up -d
openssl rand -hex 32 # copy into AG_JWT_SECRET in .env
openssl rand -base64 32 # copy into AG_CREDENTIAL_ENCRYPTION_KEY in .env
pnpm nx run db:migrate
AG_BOOTSTRAP_ADMIN_EMAIL=admin@example.com AG_BOOTSTRAP_ADMIN_PASSWORD='<temporary-password>' pnpm nx run identity:bootstrap-admin
pnpm nx serve server
pnpm nx serve web
```

The demo PostgreSQL MCP server is available at `http://localhost:4000/mcp` (stateless
Streamable HTTP: `POST` only, `GET`/`DELETE` answer 405) with a `/healthz` probe.
The server keeps Argon2 external to the webpack bundle so Node can locate its native
binary. Keep `mergeExternals: true` in the server webpack plugin configuration; otherwise
the plugin replaces the custom external and the bundled native module cannot load.
Console JWTs use `AG_JWT_SECRET`. The first admin is created once through the bootstrap command;
admins then create users and each user manages personal agent tokens. The gateway validates those
tokens against PostgreSQL; only SHA-256 token digests are stored. Tool-call outcomes are recorded
in `audit_events`. Set `AG_CREDENTIAL_ENCRYPTION_KEY` to a base64-encoded 32-byte key before
registering MCP servers; credentials are encrypted with AES-256-GCM and never returned by the
registry API.
`server` is the single backend: console REST (`/api/v1`) and the agent MCP endpoint (`/mcp`)
are feature modules in the same process. Its liveness endpoint is `http://localhost:3000/healthz`.
The access migration seeds six roles and the initial role matrix. Console admins can inspect
roles and policies at `/api/v1/access/roles` and `/api/v1/access/permissions`, grant or revoke
roles at `/api/v1/access/users/:userId/roles/:roleKey`, and add/remove policies through
`POST`/`DELETE /api/v1/access/permissions`. MCP tools are denied unless an effective role permits
them; permission changes are picked up through PostgreSQL notifications.

Admins register HTTP or stdio upstreams with `POST /api/v1/servers` (transport configuration and
credentials), discover their tools with `POST /api/v1/servers/:id/discover`, and review the
discovered definitions at `GET /api/v1/servers/:id/tools`. New tools are disabled and have no risk
level until an admin sets both using `PATCH /api/v1/servers/:id/tools/:toolName`. Only enabled
tools permitted by the caller's role are exposed through `/mcp`, qualified as
`<prefix>__<tool>`. HTTP upstreams labelled `production`, and every HTTP upstream registered while
AgentGate itself runs in production, must use HTTPS. For stdio servers, credentials are
passed as environment variables to the child process; do not put secrets in command arguments.
The demo PostgreSQL MCP server can be registered as a stdio upstream using command `node` (or
`process.execPath`), arguments `["--import","tsx","apps/demo-mcp-postgres/src/main.ts"]`, and an
encrypted `AG_DEMO_DATABASE_URL` credential pointing at the isolated demo database (`agentgate_demo` with the read-only `demo_reader` role).

Policies can require approval from a role that is marked as eligible to approve. When a tool call
requires approval, the gateway creates a numbered request and returns its number to the agent.
Approvers with the required effective role review pending requests at `GET /api/v1/approvals` and
decide with `POST /api/v1/approvals/:requestNumber/decision`, sending `{"decision":"APPROVE"}` or
`{"decision":"DENY"}` with a required comment. Request arguments are not stored; the request is
bound to the requester, tool name, and a SHA-256 hash of canonicalized arguments. Pending requests
expire after 30 minutes. Retrying the identical tool call after approval consumes the approval once;
replays are denied.

Admins can search audit events at `GET /api/v1/audit` using `userId`, `toolName`, `decision`,
`from`, and `to` query parameters. Results are ordered newest first and paged with the returned
`nextCursor` (default limit 50, maximum 100). Audit records include the user and token, tool,
decision, outcome, reason, latency, and timestamp; tool arguments and results are not stored.
The database enforces append-only behavior. `GET /api/v1/dashboard` returns calls and denials
today, pending approvals, active users, top tools, and recent activity. Both endpoints are
restricted to console admins.

## Verification

```sh
pnpm nx run-many -t lint typecheck test build
pnpm nx run-many -t int-test -p db server
pnpm nx int-test server
pnpm exec playwright install   # once: downloads the e2e browsers
pnpm nx e2e web-e2e            # add `-- --project=chromium` to run one browser
```

The console is available at `http://localhost:4200` when running `pnpm nx serve web`.
In development, `/api/v1` and `/mcp` are proxied to the server at `http://localhost:3000`;
deployments should route the same paths to the backend, because agent connection snippets use the
console origin's `/mcp` URL. Console sessions are kept in the current browser
tab. Admins can use the dashboard, audit explorer, user and access management, and MCP registry;
approvers can review requests, and every user can manage their own agent tokens and access view.
New agent-token secrets are shown once and are not stored in the browser after leaving the page.

## Local demo runbook

For a demo database, use the seeded role and policy catalog from the migrations and create three
local demo accounts. Add unique values for the three `AG_DEMO_*_PASSWORD` variables to your
ignored `.env` file. Run this **instead of** the single-admin bootstrap command above:

```sh
pnpm nx run server:seed-demo
```

The demo seeder is disabled in production (`AG_NODE_ENV` or `NODE_ENV`), requires migrations to
have run, never uses default passwords, and does not change existing account passwords. It grants
`DEVELOPER` to `member@agentgate.test` and `LEAD_DEVELOPER` to `approver@agentgate.test`. Newly
created accounts require a password change at first sign-in. Do not store these passwords in shell
history or committed files.

1. Start PostgreSQL and the demo MCP server with `docker compose up -d`.
2. Set `AG_JWT_SECRET`, `AG_CREDENTIAL_ENCRYPTION_KEY`, and the three demo passwords in the ignored
   `.env` file, then run `pnpm nx run db:migrate` and the seed command above.
3. In separate terminals, run `pnpm nx serve server` and `pnpm nx serve web`.
4. Sign in as `admin@agentgate.test`, change the temporary password, and review Roles & policies.
   Register the local demo upstream at `http://localhost:4000/mcp`, discover its tools, and enable
   only the read-only `list_tables` tool for the demo.
5. In Roles & policies, add an `APPROVAL_REQUIRED` policy for `DEVELOPER` on
   `demo__list_tables`, selecting `LEAD_DEVELOPER` as the approver.
6. Sign in as the member, change the temporary password, create a personal token, and connect an
   MCP client using the displayed settings. Request `list_tables`; the call should wait for
   approval. Sign in as the approver, approve it with a comment, then retry the identical call.
7. Return to the admin account to inspect the audit explorer and dashboard.

## Security notes

- The API applies Helmet's standard response headers. HSTS is enabled only when
  `AG_NODE_ENV=production` or `NODE_ENV=production`; production deployments must terminate TLS and
  route the console and API through the same origin. The API does not enable cross-origin access by
  default.
- **Access control (OWASP A01):** REST admin actions use server-side role guards; MCP access
  defaults to deny and evaluates inherited roles and policies.
- **Cryptography (A02):** Passwords use Argon2id, console JWTs expire after one hour and can be
  revoked, agent tokens are stored as SHA-256 digests, and upstream credentials use AES-256-GCM.
  Supply a cryptographically random `AG_JWT_SECRET` of at least 32 bytes and a base64-encoded
  32-byte `AG_CREDENTIAL_ENCRYPTION_KEY`.
- **Input and configuration (A03/A05):** API inputs are schema-validated and database operations
  use parameterized queries. Never use the development credentials in `docker-compose.yml` outside
  a local machine; its ports are bound to loopback.
- **Logging (A09):** Request logging redacts authorization and credential fields; audit events
  exclude tool arguments and results.
- **Upstream trust (A10):** Admins can register HTTP endpoints and stdio commands. Treat this as a
  privileged server egress/code-execution boundary: restrict admin accounts, production network
  egress, and stdio commands to reviewed upstreams.
- The console keeps its bearer token in tab-scoped `sessionStorage`; an XSS flaw could expose the
  active tab's token. Keep the static console's production CSP strict and serve it only over TLS.
- **Rate limiting:** Authenticated MCP requests share PostgreSQL-backed limits across replicas:
  120 requests per user and 1,200 deployment-wide per minute. Rejected requests return HTTP 429.
  Rate-limit unauthenticated traffic, login, and the console API at the trusted ingress.

After applying the database migrations, **Temporary access** in the console lets users request
expiring roles. Admins approve global grants; designated team approvers approve grants for their
team's connectors. The gateway also blocks suspected credentials in outbound tool arguments and
masks recognized secrets and common PII in textual and structured tool results. See the
[Developer Guide](Docs/Developer-Guide.md) for setup, condition syntax, and DLP limitations.

See the engineering plan in `Docs/` for the architecture, phase exit criteria, and
contribution conventions. Start with the [User Manual](Docs/User-Manual.md) for console usage and
the [Developer Guide](Docs/Developer-Guide.md) for running the server, console, and database.
