# AgentGate Developer Guide

How to set up, run, test and work on AgentGate locally. For using the console, see the
[User Manual](./User-Manual.md). Read [Architecture](./Architecture.md) and
[Engineering Conventions](./Engineering-Conventions.md) before changing code.

## Contents

1. [Architecture at a glance](#1-architecture-at-a-glance)
2. [Prerequisites](#2-prerequisites)
3. [First-time setup](#3-first-time-setup)
4. [Running the application](#4-running-the-application)
5. [Load demo data](#5-load-demo-data)
6. [Configuration reference](#6-configuration-reference)
7. [Testing and quality checks](#7-testing-and-quality-checks)
8. [Repository layout](#8-repository-layout)
9. [Common tasks](#9-common-tasks)
10. [Troubleshooting](#10-troubleshooting)

## 1. Architecture at a glance

```text
 Browser ──▶ web (Angular, :4200) ──/api/v1 proxy──▶ ┐
                                                     │  server (NestJS, :3000)
 MCP client (VS Code, Cursor, Claude) ──/mcp──────▶ │  ├─ console REST  /api/v1
                                                     │  ├─ MCP gateway   /mcp
                                                     │  └─ health        /healthz
                                                     ▼
                                     PostgreSQL 17 (:5432)
                                                     │
                     upstream MCP servers (HTTP or stdio), e.g. demo-mcp-postgres (:4000)
```

| Component           | Technology                  | Local URL                        |
| ------------------- | --------------------------- | -------------------------------- |
| `web`               | Angular 22                  | `http://localhost:4200`          |
| `server`            | NestJS (single backend)     | `http://localhost:3000`          |
| PostgreSQL          | Docker Compose, Postgres 17 | `localhost:5432`                 |
| `demo-mcp-postgres` | Docker Compose, MCP server  | `http://localhost:4000/mcp`      |

The workspace is an Nx monorepo managed with pnpm. See [ADR 0010](./adr/0010-single-server-app.md)
for why the console API and MCP gateway share one server process.

## 2. Prerequisites

- **Node.js 24.21.0** — `nvm use` reads `.nvmrc`.
- **pnpm 12.30.1** — `corepack enable`.
- **Docker with Compose** — Docker Desktop, OrbStack or Colima. Required for PostgreSQL, the demo
  MCP server and integration tests.
- **OpenSSL** — for generating secrets.

### macOS without Docker Desktop (Colima)

```sh
brew install colima docker docker-compose docker-buildx
colima start --cpu 4 --memory 4
```

Add `"cliPluginsExtraDirs": ["/opt/homebrew/lib/docker/cli-plugins"]` to `~/.docker/config.json`
so `docker compose` is found. Integration tests detect Colima's socket automatically.

## 3. First-time setup

Run all commands from the repository root.

```sh
nvm use
corepack enable
pnpm install --frozen-lockfile
cp .env.example .env
```

Generate the two required secrets and paste them into `.env`:

```sh
openssl rand -hex 32     # → AG_JWT_SECRET
openssl rand -base64 32  # → AG_CREDENTIAL_ENCRYPTION_KEY
```

Start the infrastructure and create the database schema:

```sh
docker compose up -d          # PostgreSQL + demo MCP server
docker compose ps             # wait until postgres is "healthy"
pnpm nx run db:migrate        # applies libs/server/db/src/migrations/*.sql
```

Migrations also seed the role catalog and the initial policy matrix.

Create the first user, choosing **one** of these:

- **Single admin** (clean environment):

  ```sh
  AG_BOOTSTRAP_ADMIN_EMAIL=admin@example.com \
  AG_BOOTSTRAP_ADMIN_PASSWORD='<temporary-password>' \
  pnpm nx run identity:bootstrap-admin
  ```

- **Demo accounts** (admin, approver, member) — see [Load demo data](#5-load-demo-data).

Nx loads the root `.env` file for every task, so `.env` values are available to these commands.

## 4. Running the application

Use separate terminals for the backend and frontend:

```sh
# Terminal 1 — backend (console API + MCP gateway)
pnpm nx serve server

# Terminal 2 — console
pnpm nx serve web
```

Then open `http://localhost:4200`. In development, the Angular dev server proxies `/api/v1` and
`/mcp` to `http://localhost:3000` (see `apps/web/proxy.conf.json`).

Both commands are **watch-mode servers**: they keep running and rebuild on changes. Stop them with
`Ctrl+C`.

Health checks:

```sh
curl http://localhost:3000/healthz    # server
curl http://localhost:4000/healthz    # demo MCP server
```

### Day-to-day start and stop

```sh
docker compose up -d     # start infrastructure (data persists in the postgres-data volume)
pnpm nx serve server
pnpm nx serve web

docker compose down      # stop infrastructure, keep data
docker compose down -v   # stop and DELETE the local database
```

After `down -v`, rerun `pnpm nx run db:migrate` and create users again.

### Running the demo MCP server outside Docker

Compose runs it over HTTP on port 4000. You can also register it with AgentGate as a **stdio**
upstream: command `node`, arguments
`["--import","tsx","apps/demo-mcp-postgres/src/main.ts"]`, and credential
`{"AG_DATABASE_URL": "postgresql://agentgate:agentgate_dev@localhost:5432/agentgate"}`.

### Connecting an MCP client

Sign in to the console, open **My access**, create an agent token and copy the generated
VS Code, Cursor or Claude Desktop settings. The snippets point at the console origin's `/mcp` path
(`http://localhost:4200/mcp` in development, proxied to the server; the same origin in production).
The client sends `Authorization: Bearer <token>` to that URL (stateful Streamable HTTP with an
`Mcp-Session-Id`); `http://localhost:3000/mcp` also works directly in development.

When tools, servers, roles, policies, team membership or temporary access change, connected
clients receive `notifications/tools/list_changed` and refresh their tool list without a restart.
Clients without `list_changed` support still need to reconnect to see new tools; removals and
denials always apply immediately. Run multiple server instances behind sticky routing on
`Mcp-Session-Id` (see [ADR-0011](./adr/0011-stateful-mcp-sessions.md)).

### Gateway controls

Apply the database migrations before rolling out the new server. Teams are provisioned through the
admin API under `/api/v1/access/teams`:

| Method and path | Body / use |
| --- | --- |
| `GET /access/teams` | List teams and their IDs |
| `POST /access/teams` | `{ "name": "Payments" }` |
| `PUT /access/teams/:teamId/members/:userId` | `{ "canApprove": false }`; use `true` to designate an approver |
| `DELETE /access/teams/:teamId/members/:userId` | Remove membership and its scoped access |
| `PUT /access/teams/servers/:serverId` | `{ "teamId": "<uuid>" }`; set `null` to clear ownership |

Paths in the table are relative to `/api/v1`. Team scoping applies at the connector boundary,
not at the repo or schema argument boundary. Give each team its own connector with upstream
credentials limited to resources it owns. Existing global roles still apply across connectors.
Temporary grants cannot include admin roles and never confer the authority to approve other
requests or tool calls.

In **Roles & policies**, the top-level rules array means AND. `ALL` and `ANY` take a `rules`
array; `NOT` takes a single `rule`. Scalar conditions use `argument`, `operator`, and `value`:
`ARG_EQUALS`, `ARG_NOT_EQUALS`, `ARG_IN`, and `ARG_NOT_IN`. `ARG_GT`, `ARG_GTE`, `ARG_LT`, and
`ARG_LTE` require a numeric value. Missing or incompatible input does not satisfy a negated
comparison. `UTC_TIME_BETWEEN` takes `start` and `end` in `HH:mm` UTC; end is exclusive and windows
may cross midnight. The existing `SQL_STATEMENT_IN` operator remains available.

```json
[
  {
    "operator": "ANY",
    "rules": [
      { "argument": "mode", "operator": "ARG_IN", "value": ["preview", "summary"] },
      { "operator": "UTC_TIME_BETWEEN", "start": "09:00", "end": "17:00" }
    ]
  }
]
```

DLP recognizes common plaintext credential patterns, credential-named JSON fields, emails, common
phone formats, and Luhn-valid card numbers. It is best-effort: it does not decode binary or encoded
payloads, and it does not replace upstream access controls. MCP limits use one-minute PostgreSQL
buckets shared by all instances; use trusted ingress limits for login, console API and unauthenticated
traffic.

## 5. Load demo data

Use this **instead of** the single-admin bootstrap command.

1. Add unique passwords to `.env`:

   ```sh
   AG_DEMO_ADMIN_PASSWORD=...
   AG_DEMO_APPROVER_PASSWORD=...
   AG_DEMO_MEMBER_PASSWORD=...
   ```

2. Run migrations (if not done) and the seeder:

   ```sh
   pnpm nx run db:migrate
   pnpm nx run server:seed-demo
   ```

This creates:

| Account                   | Console role | MCP role         |
| ------------------------- | ------------ | ---------------- |
| `admin@agentgate.test`    | admin        | —                |
| `approver@agentgate.test` | approver     | `LEAD_DEVELOPER` |
| `member@agentgate.test`   | member       | `DEVELOPER`      |

The seeder is idempotent, refuses to run in production, never uses default passwords, and does not
overwrite existing passwords. All accounts must change their password at first sign-in. Follow the
[User Manual end-to-end example](./User-Manual.md#7-end-to-end-example) to exercise the full flow.

## 6. Configuration reference

All variables live in the root `.env` (ignored by git). Never commit real secrets.

| Variable                       | Required        | Default / example                                                    | Purpose                                                              |
| ------------------------------ | --------------- | -------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `AG_NODE_ENV`                  | No              | `development`                                                        | `production` enables HSTS and blocks the demo seeder                  |
| `AG_PORT`                      | No              | `3000`                                                               | Server port                                                          |
| `AG_LOG_LEVEL`                 | No              | `info`                                                               | Pino log level                                                       |
| `AG_DATABASE_URL`              | Yes             | `postgresql://agentgate:agentgate_dev@localhost:5432/agentgate`      | PostgreSQL connection                                                |
| `AG_JWT_SECRET`                | Yes             | `openssl rand -hex 32`                                               | Signs console JWTs (≥ 32 bytes)                                      |
| `AG_CREDENTIAL_ENCRYPTION_KEY` | Yes             | `openssl rand -base64 32`                                            | AES-256-GCM key for upstream credentials                             |
| `AG_DEMO_*_PASSWORD`           | For seed-demo   | —                                                                    | Passwords for the three demo accounts                                |
| `AG_BOOTSTRAP_ADMIN_EMAIL`     | For bootstrap   | —                                                                    | First admin (pass on the command line)                               |
| `AG_BOOTSTRAP_ADMIN_PASSWORD`  | For bootstrap   | —                                                                    | First admin's temporary password                                     |

`NODE_ENV=production` is also recognised as production.

## 7. Testing and quality checks

```sh
pnpm nx run-many -t lint typecheck test build   # unit tests, lint, types, builds
pnpm nx run-many -t int-test                    # PostgreSQL integration tests (Docker required)
pnpm exec playwright install                    # once: download E2E browsers
pnpm nx e2e web-e2e                             # console E2E (mocked API)
pnpm nx e2e web-e2e -- --project=chromium       # one browser only
pnpm format:check                               # Prettier
```

- **Unit tests** use Vitest and run next to the code as `*.spec.ts`.
- **Integration tests** (`*.int-spec.ts`) start a throwaway PostgreSQL via Testcontainers.
- **E2E tests** live in `apps/web-e2e` and start the web dev server automatically.
- Run only affected projects with `pnpm nx affected -t lint test typecheck`.

Git hooks (Husky) run lint-staged on commit, and commit messages must follow Conventional Commits
(enforced by commitlint). Do not bypass hooks with `--no-verify`.

## 8. Repository layout

```text
apps/
  server/              NestJS backend: bootstraps all server modules; seed-demo CLI
  web/                 Angular console (pages/, core/ auth, API client, route guards)
  web-e2e/             Playwright tests
  demo-mcp-postgres/   Demo MCP server exposing list_tables and query
libs/
  server/
    platform/          Environment, logging, security headers, health
    db/                Database module, SQL migrations, migrate CLI
    identity/          Users, passwords, console sessions, agent tokens, bootstrap-admin CLI
    access/            Roles, grants, policies (/api/v1/access)
    policy-engine/     Pure policy evaluation (no framework or I/O)
    registry/          Upstream MCP servers, credentials, tool discovery (/api/v1/servers)
    mcp-proxy/         MCP gateway endpoint (/mcp)
    approval/          Approval requests and decisions (/api/v1/approvals)
    audit/             Audit log and dashboard (/api/v1/audit, /api/v1/dashboard)
    testing/           Shared test helpers (Testcontainers)
  shared/              Contracts and utilities shared by server and web
  web/ui/              Design system components and tokens
Docs/                  Architecture, conventions, build plan, ADRs, manuals
```

Server libraries follow a hexagonal layout (`domain/`, `application/`, `infrastructure/`,
`interface/`); import other libraries only through their `index.ts`.

## 9. Common tasks

| Task                         | How                                                                                                                      |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Add a database change        | Add the next numbered SQL file in `libs/server/db/src/migrations/`, then run `pnpm nx run db:migrate`.                   |
| Add a REST endpoint          | Add it to the owning library's `interface/` controller; validate input and enforce roles on the server.                  |
| Add a console page           | Create it under `apps/web/src/app/pages/`, register it in `app.routes.ts` with the right guards, and add nav if needed. |
| Generate code                | Prefer Nx/Angular generators, e.g. `pnpm nx g @nx/angular:component ...`.                                                |
| Visualise project graph      | `pnpm nx graph`                                                                                                          |
| Reset local data             | `docker compose down -v && docker compose up -d && pnpm nx run db:migrate`                                               |

Follow TDD and keep [Build-Plan.md](./Build-Plan.md) and ADRs up to date when scope or design
changes.

## 10. Troubleshooting

| Symptom                                               | Fix                                                                                                                           |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Console login fails with a network error              | The server is not running on port 3000. Start `pnpm nx serve server`.                                                         |
| Server fails at startup on missing configuration      | Check `AG_JWT_SECRET`, `AG_CREDENTIAL_ENCRYPTION_KEY` and `AG_DATABASE_URL` in `.env`.                                        |
| `ECONNREFUSED 127.0.0.1:5432`                         | Run `docker compose up -d` and wait until `postgres` is healthy.                                                              |
| `relation ... does not exist`                         | Run `pnpm nx run db:migrate`.                                                                                                 |
| Seeder says migrations or passwords are missing       | Run migrations and set all three `AG_DEMO_*_PASSWORD` values.                                                                 |
| Port 3000 or 4200 already in use                      | Find the process with `lsof -i :3000` and stop it with `kill <PID>`.                                                          |
| `docker compose` not found (Colima)                   | Add the `cliPluginsExtraDirs` setting shown in [Prerequisites](#2-prerequisites).                                             |
| Integration tests cannot reach Docker                 | Start Docker/Colima; `docker ps` must work.                                                                                   |
| Playwright says browsers are missing                  | Run `pnpm exec playwright install`.                                                                                           |
| `serve` command "never finishes"                      | Expected: dev servers run in watch mode until stopped.                                                                        |
