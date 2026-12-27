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
`<prefix>__<tool>`. Production HTTP upstreams must use HTTPS. For stdio servers, credentials are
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

See the engineering plan in `Docs/` for the architecture, phase exit criteria, and
contribution conventions.
