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
openssl rand -hex 32 # copy the output into AG_JWT_SECRET in .env
pnpm nx run db:migrate
AG_BOOTSTRAP_ADMIN_EMAIL=admin@example.com AG_BOOTSTRAP_ADMIN_PASSWORD='<temporary-password>' pnpm nx run identity:bootstrap-admin
pnpm nx serve server
pnpm nx serve web
```

The demo PostgreSQL MCP server is available at `http://localhost:4000/mcp` (stateless
Streamable HTTP: `POST` only, `GET`/`DELETE` answer 405) with a `/healthz` probe.
Console JWTs use `AG_JWT_SECRET`. The first admin is created once through the bootstrap command;
admins then create users and each user manages personal agent tokens. The gateway validates those
tokens against PostgreSQL and exposes the demo upstream tools as `pgdemo__list_tables` and
`pgdemo__query`; only SHA-256 token digests are stored. Tool-call outcomes are recorded in
`audit_events`. The gateway starts the demo upstream as a separate stdio MCP process using
`AG_DEMO_DATABASE_URL` (configured separately for the isolated `agentgate_demo` database and the
read-only `demo_reader` role).
`server` is the single backend: console REST (`/api/v1`) and the agent MCP endpoint (`/mcp`)
are feature modules in the same process. Its liveness endpoint is `http://localhost:3000/healthz`.
The access migration seeds six roles and the initial role matrix. Console admins can inspect
roles and policies at `/api/v1/access/roles` and `/api/v1/access/permissions`, grant or revoke
roles at `/api/v1/access/users/:userId/roles/:roleKey`, and add/remove policies through
`POST`/`DELETE /api/v1/access/permissions`. MCP tools are denied unless an effective role permits
them; permission changes are picked up through PostgreSQL notifications.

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
