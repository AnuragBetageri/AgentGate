# AgentGate: Application Design

**Stack:** Angular + TypeScript end to end, PostgreSQL at the core

> **Scope note:** This document describes the full target design. The agreed **core scope** is defined in `AgentGate-Project-Document.docx`, maintained separately. The core system is a single NestJS + Angular + PostgreSQL app with JWT login and agent tokens, roles, a policy engine, approvals, audit logs and a dashboard. SSO, DLP masking, the hash-chained audit log, Redis, Slack and AI features come in Complexity Levels 1–3.
>
> **Engineering plan:** how the code is structured and built is defined in [Architecture.md](./Architecture.md), [Engineering-Conventions.md](./Engineering-Conventions.md), [Build-Plan.md](./Build-Plan.md) and the [ADRs](./adr/README.md). Where this document differs for the core scope, those files and the project document win. In particular, core uses JWT + agent tokens with no Keycloak/Redis ([ADR-0008](./adr/0008-core-identity-and-infrastructure.md)), and approvals complete by retry ([ADR-0009](./adr/0009-approvals-by-retry.md)).

AgentGate is an MCP gateway. AI agents (Copilot, Claude, Cursor, internal bots) connect to AgentGate instead of directly to GitHub, databases or Jira. Every request is authenticated, checked against role-based policies, held for approval if needed, masked for sensitive data and written to a tamper-evident audit log. Only then is it forwarded to the real MCP server.

---

## 1. Stack at a glance

| Layer | Choice | Why it fits Angular + TypeScript |
|---|---|---|
| Admin console | **Angular (latest stable, v21+)**: standalone components, signals, zoneless | Required stack |
| UI kit | **Angular Material 3 + CDK** (tables, virtual scroll, dialogs, drag-drop) | Official Angular UI library; themed in In Time Tec orange |
| Console state | **NgRx SignalStore** | Signal-based, little boilerplate, works naturally with Angular signals |
| Charts | **ngx-echarts** (Apache ECharts) | Good charts for time series and heatmaps, with an Angular wrapper |
| Console auth | **angular-auth-oidc-client** (code flow + PKCE) | Certified OIDC library for Angular |
| Backend framework | **NestJS** (TypeScript, Express adapter) | Architecture modelled on Angular (modules, DI, decorators, guards), so one mental model front and back |
| MCP | **@modelcontextprotocol/sdk** (official TypeScript SDK) | Server + client classes, Streamable HTTP and stdio transports, OAuth helpers for Express |
| Database | **PostgreSQL 17+** | The core of the project: RLS, partitioning, triggers, recursive CTEs, LISTEN/NOTIFY, JSONB |
| DB access | **Drizzle ORM** + hand-written SQL migrations | TypeScript-first and close to SQL; raw SQL for partitions, RLS, triggers and functions |
| Cache / queues | **Redis 7** + **BullMQ** (`@nestjs/bullmq`) | Rate limits, caches, background jobs, live-event fan-out |
| Identity | **Keycloak** (OIDC/OAuth 2.1, SSO, groups, device flow) | Free, self-hosted, federates Google/Microsoft Entra; supports what MCP auth needs |
| Validation / contracts | **Zod** schemas in a shared library (+ `nestjs-zod`) | One source of truth for types in Angular, NestJS and MCP (the SDK uses Zod too) |
| SQL parsing (policies) | **node-sql-parser** | Detects DELETE/DROP/UPDATE and the tables touched in SQL tool arguments |
| Rate limiting | **rate-limiter-flexible** (Redis) | Token bucket shared across gateway instances |
| Slack approvals | **@slack/bolt** | Interactive Approve/Deny buttons |
| Logging / metrics | **pino** (`nestjs-pino`), **OpenTelemetry**, Prometheus endpoint | Structured logs and gateway latency metrics |
| Monorepo | **Nx** + **pnpm** workspaces | First-class Angular + NestJS support, shared libraries, affected builds, enforced module boundaries |
| Tests | **Vitest** everywhere (Angular compiler and Vite TypeScript transform), **Testcontainers** (real Postgres), **Playwright** (E2E). TDD, see [ADR-0006](./adr/0006-tdd-and-testing-pyramid.md) | |
| Runtime / deploy | **Node.js 24 LTS**, **Docker Compose** (dev/demo), nginx serving Angular | |

**Key idea: TypeScript everywhere.** The policy engine, DLP detectors and API contracts are plain TypeScript libraries. The gateway uses them to enforce rules, the API uses them for the policy simulator, and Angular uses them for typed forms.

---

## 2. Scope

**MVP (must demo):**
- SSO login
- Gateway in front of 3 MCP servers
- Role-based access (6 roles, hierarchy, team scope, temporary access)
- Argument-based policies
- Approvals (web + Slack)
- Data masking
- Hash-chained audit log
- Live dashboard
- Policy simulator
- "Who can access what" view

**Stretch:**
- Tool-definition pinning (rug-pull detection)
- Taint tracking
- Anomaly alerts
- CLI stdio bridge
- Compliance export

**Out of scope:**
- Billing
- Multi-region
- Per-user upstream OAuth tokens (the MVP uses company service credentials; the gateway attributes every call to the real user in the audit log)

---

## 3. Architecture

```mermaid
flowchart LR
  subgraph Clients
    A1[VS Code / Copilot]:::c
    A2[Claude / Cursor]:::c
    A3[Internal bots]:::c
    CLI[agentgate CLI<br/>stdio bridge]:::c
    WEB[Angular Admin Console]:::w
  end

  subgraph AgentGate
    subgraph SRV[server · one NestJS app]
      GW[Gateway module /mcp<br/>MCP SDK]:::g
      API[Console API modules /api/v1<br/>REST + SSE]:::g
    end
    WK[Worker<br/>NestJS + BullMQ]:::g
  end

  KC[Keycloak<br/>SSO / OAuth]:::i
  PG[(PostgreSQL)]:::d
  RD[(Redis)]:::d
  SL[Slack]:::i

  subgraph Upstream MCP servers
    U1[GitHub MCP<br/>remote HTTP]
    U2[Postgres MCP<br/>stdio, spawned by gateway]
    U3[Tickets MCP<br/>stdio]
  end

  A1 & A2 & A3 -->|MCP Streamable HTTP + OAuth| GW
  CLI -->|HTTPS| GW
  WEB -->|REST / SSE| API
  GW --> U1 & U2 & U3
  GW <--> PG
  GW <--> RD
  API <--> PG
  API <--> RD
  WK <--> PG
  WK <--> RD
  WK --> SL
  SL -->|button clicks| API
  GW -. verify JWT .-> KC
  WEB -. login .-> KC
  classDef c fill:#474C53,color:#fff
  classDef w fill:#F26323,color:#fff
  classDef g fill:#2F3338,color:#FFA737
  classDef d fill:#FFA737,color:#2F3338
  classDef i fill:#eee,color:#333
```

| Service | Responsibility | Scales by |
|---|---|---|
| **server** | One NestJS app made of modules. **Gateway module** (`/mcp`): MCP endpoint for agents; auth, policy, approvals, DLP, rate limits, upstream connections, audit writes. **Console API modules** (`/api/v1`): users, roles, servers, policies, approvals, audit queries, stats, SSE live feed, Slack interaction webhook | Horizontal (stateless in core; sticky on `Mcp-Session-Id` once stateful MCP sessions are used) |
| **worker** | Slack notifications, grant expiry, partition maintenance, materialized-view refresh, anomaly detection, tool drift checks, nightly chain verification | 1–2 instances |
| **web** | Angular SPA served by nginx | CDN/static |

The gateway (data plane) and console API (control plane) are separate **modules** in one app ([ADR-0010](./adr/0010-single-server-app.md)). They share domain modules in-process, so there is one deployable to run. If agent traffic ever needs isolation, the same image runs gateway-only instances (`AG_MODULES=gateway`) without a code split.

---

## 4. Monorepo layout (Nx)

The authoritative layout, library tags and per-module layering (hexagonal: `domain` → `application` → `infrastructure` → `interface`) are in [Architecture.md §3–4](./Architecture.md#3-repository-layout-nx-monorepo-pnpm). In summary:

```
agentgate/
├─ apps/
│  ├─ web/                  Angular admin console (composition root)
│  ├─ web-e2e/              Playwright journeys
│  ├─ server/               NestJS composition root: gateway module (/mcp) + console API modules (/api/v1)
│  ├─ worker/               (Complexity 1+) NestJS standalone app + BullMQ processors
│  ├─ cli/                  (Complexity 2) `agentgate` CLI (login, connect, config)
│  ├─ demo-mcp-postgres/    small MCP server: query/list_tables (for the demo)
│  └─ demo-mcp-tickets/     small MCP server: Jira-like tickets
├─ libs/
│  ├─ shared/contracts/     Zod schemas + inferred types (DTOs, error codes)
│  ├─ shared/util/          Clock, IdGenerator, small helpers
│  ├─ server/<module>/      identity, access, registry, mcp-proxy, approvals, audit
│  ├─ server/policy-engine/ pure TS: evaluate permissions + argument rules (no I/O)
│  ├─ server/db/            Drizzle schema (one file per module), SQL migrations, seed
│  ├─ server/crypto/        envelope encryption (AES-256-GCM), token hashing
│  ├─ server/platform/      config, logging, error mapping, guards, health
│  ├─ server/testing/       Testcontainers, builders, in-memory fakes
│  ├─ server/dlp/           (Complexity 1) pure TS detectors (secrets, PII, Aadhaar/PAN)
│  ├─ web/ui/               design system: theme, tokens, ag-* components
│  ├─ web/core/             auth state, interceptors, guards, shell
│  └─ web/<domain>/         feature + data-access (+ ui) per console area
├─ infra/
│  ├─ docker-compose.yml
│  ├─ keycloak/realm-agentgate.json   (Complexity 2) realm, clients, groups, demo users
│  └─ nginx/
└─ nx.json, package.json, pnpm-workspace.yaml, tsconfig.base.json
```

---

## 5. Gateway (data plane)

### 5.1 Endpoints

| Endpoint | Purpose |
|---|---|
| `POST/GET/DELETE /mcp` | MCP Streamable HTTP (requests, server→client SSE stream, session end) |
| `GET /.well-known/oauth-protected-resource` | RFC 9728 metadata telling MCP clients to log in via Keycloak |
| `GET /healthz`, `GET /metrics` | Health and Prometheus metrics |

Built on the Express adapter, so the MCP SDK's `StreamableHTTPServerTransport`, `requireBearerAuth` and auth metadata router plug in directly.

### 5.2 Session lifecycle

1. The client calls `/mcp` without a token and gets `401` plus a `WWW-Authenticate` header pointing to the resource metadata. The client runs the OAuth login in a browser (Keycloak SSO).
2. The client sends `initialize` with a Bearer JWT. The gateway:
   - verifies the signature against Keycloak's JWKS (cached), plus the audience and expiry;
   - maps the token's `sub` to a `users` row;
   - creates an `agent_sessions` row (client name/version, IP).
3. The gateway creates one low-level MCP `Server` per session with a `SessionContext`: user, org, effective roles, teams and taint flag.
   - It uses the low-level `Server` (not `McpServer`) because it proxies dynamic tools with raw JSON Schemas.
4. When the user's roles or the policies change (Postgres `NOTIFY`), the gateway recomputes the context and sends `notifications/tools/list_changed`, so the agent refreshes its tool list.

```ts
function createSessionServer(ctx: SessionContext): Server {
  const server = new Server(
    { name: 'agentgate', version: '1.0.0' },
    { capabilities: { tools: { listChanged: true } } },
  );
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: await registry.visibleTools(ctx),        // filtered by role + policy
  }));
  server.setRequestHandler(CallToolRequestSchema, (req, extra) =>
    pipeline.handle(ctx, req.params, extra),        // the enforcement pipeline
  );
  return server;
}
```

### 5.3 The `tools/call` pipeline

```mermaid
sequenceDiagram
  participant Ag as Agent
  participant GW as Gateway
  participant PE as Policy engine (memory)
  participant DB as PostgreSQL
  participant SL as Slack/Console
  participant UP as Upstream MCP
  Ag->>GW: tools/call postgres_prod__query {sql:"DELETE ..."}
  GW->>GW: 1. resolve tool (prefix → server), check tool status
  GW->>GW: 2. rate limit (Redis token bucket)
  GW->>PE: 3. evaluate(ctx, tool, args)
  PE-->>GW: require_approval (policy #12, "destructive SQL")
  GW->>DB: 4. INSERT approvals (pending)
  DB-->>SL: worker → Slack message [Approve][Deny]
  SL->>DB: approver clicks → UPDATE ... WHERE status='pending'
  DB-->>GW: NOTIFY approval_decided
  GW->>GW: 5. DLP scan args (block secrets going out)
  GW->>UP: 6. forward with gateway-held credentials
  UP-->>GW: result
  GW->>GW: 7. DLP mask result, mark taint if untrusted output
  GW->>DB: 8. INSERT audit_events (hash-chained by trigger)
  GW->>Ag: result (masked)
```

```ts
async handle(ctx: SessionContext, call: CallToolParams, extra: RequestExtra) {
  const started = performance.now();
  const tool = this.registry.resolve(ctx.orgId, call.name);           // throws if unknown/disabled
  await this.rateLimiter.consume(ctx.userId, tool.id);
  let decision = this.policy.evaluate(ctx, tool, call.arguments ?? {});
  if (decision.effect === 'require_approval') decision = await this.approvals.await(ctx, tool, call, extra);
  if (decision.effect === 'deny') return this.finish(ctx, tool, call, decision, deniedResult(decision), started);

  this.dlp.assertNoSecrets(call.arguments, decision.obligations);       // outbound check
  const upstream = await this.connectors.get(tool.serverId);
  const raw = await upstream.callTool({ name: tool.upstreamName, arguments: call.arguments },
                                      undefined, { signal: extra.signal, timeout: tool.timeoutMs });
  const { result, findings } = this.dlp.mask(raw, decision.obligations);
  if (tool.untrustedOutput) this.sessions.taint(ctx, tool);
  return this.finish(ctx, tool, call, decision, result, started, findings);  // writes audit, returns
}
```

### 5.4 Upstream connectors

- **Remote HTTP servers** (e.g. GitHub's hosted MCP server): `StreamableHTTPClientTransport` with the company token, decrypted from `server_credentials` in memory only.
- **stdio servers** (e.g. Postgres MCP): spawned by the gateway with `StdioClientTransport`.
  - The credential goes into the process environment at spawn time.
  - In production, each server runs in its own container with no inbound network access.
  - A supervisor restarts crashed processes with backoff.
- **Pooling:** one MCP `Client` per upstream server, shared by all sessions. Upstream calls are stateless, and the gateway attributes each call to a user in the audit log.
- **Health:** the gateway pings every 30s and records `mcp_servers.status`; the console shows a red dot when a server is down.

### 5.5 Tool aggregation, naming and pinning

- **Naming:** tools are exposed as `<serverPrefix>__<tool>`, e.g. `github__create_pull_request` or `pgprod__query`, so names from different servers never clash.
- **Discovery:** on registration, and every 15 minutes (worker), the gateway calls `tools/list` upstream and upserts the results into `tools`.
- **Pinning (rug-pull protection):**
  - `definition_hash = sha256(canonical JSON of name, description, inputSchema, annotations)`.
  - New tools start as `pending_review`. Once an admin approves, `approved_hash` is set.
  - If an upstream definition changes later, the tool becomes `changed_pending_review`: it's hidden from agents, an alert fires, and the console shows a diff for the admin to approve.
- **Admin metadata per tool:**
  - `risk_level`: low / medium / high / critical;
  - `untrusted_output`: whether the tool returns external content such as issue bodies or web pages;
  - `timeout_ms`.

### 5.6 Policy engine (`libs/policy-engine`)

A **policy** is a row in Postgres, stored as validated JSON:

```json
{
  "name": "DBA: destructive SQL on prod needs approval",
  "effect": "require_approval",
  "priority": 100,
  "subjects":   { "roles": ["dba"] },
  "resources":  { "servers": ["pgprod"], "tools": ["query"] },
  "conditions": { "all": [ { "arg": "sql", "op": "sql_statement_in",
                             "value": ["DELETE", "DROP", "TRUNCATE", "ALTER"] } ] },
  "approval":   { "approverRoles": ["dba", "security_admin"], "timeoutSec": 900 },
  "obligations": {}
}
```

- **Effects:**
  - `allow`
  - `deny`
  - `require_approval`
- **Obligations** attach conditions to an allow. Examples:
  - `{ "dlp": "strict" }` (masked production reads for a Lead Developer);
  - `{ "maxRows": 500 }`.
- **Condition operators:**
  - basic comparisons: `eq`, `neq`, `in`, `not_in`, `matches` (regex), `glob`;
  - SQL-aware: `sql_statement_in`, `sql_touches_table`;
  - context: `team_is_owner` (team scoping), `time_between`, `session_tainted`.
- **Combining:** conditions combine with `all`, `any` and `not`.

**Evaluation order:**
1. If the tool status isn't `active`, **deny**.
2. Collect candidate policies indexed by `(server, tool)`, plus wildcard policies.
3. Keep only those whose subject matches the user's **effective roles** (including inherited roles and unexpired temporary grants) and whose conditions match the arguments.
4. Combine the remaining policies:
   - any **deny** → deny (highest priority wins, and its reason is reported);
   - otherwise any **require_approval** → approval;
   - otherwise any **allow** → allow, merging obligations and keeping the strictest;
   - otherwise **default deny**, with a hint such as "request access at /access".
5. **Taint upgrade:** if the session is tainted and the tool is `high` or `critical` risk, upgrade allow to require_approval.
6. **Approval reuse:** an *approved* approval for the same user and same `args_hash` that hasn't expired turns require_approval into allow (the agent retries after approval).

**Caching:**
- The gateway compiles all of an org's policies into an in-memory index and caches it.
- Regexes and SQL operators are pre-compiled.
- A Postgres trigger on `policies`, `roles` and `user_roles` runs `pg_notify('config_changed', org_id)`. The gateway `LISTEN`s and rebuilds the index in milliseconds.
- The same library powers the **policy simulator** in the console ("Can *Priya (Intern)* call `pgprod__query` with `SELECT * FROM users`?"), which shows the decision and the matching policies.

**How the role matrix from the slides maps to policies:**

| Matrix cell | Policy |
|---|---|
| Intern → GitHub: read own team | allow `github__get_*`, `github__list_*`, `github__search_*` where `team_is_owner(repo)` |
| Developer → Merge to main: needs approval | require_approval `github__merge_pull_request` where `arg.base eq "main"` |
| Lead → Prod DB: read (masked) | allow `pgprod__query` where `sql_statement_in [SELECT]`, obligations `{dlp:"strict", maxRows:500}` |
| DBA → Prod DB: DROP/DELETE need approval | the example policy above + allow for other statements |
| Anyone → anything else | default deny |

### 5.7 Approvals

> **Core scope:** approvals return immediately with a request number, the user retries after approval, the approved request runs once (`USED`), and undecided requests expire after 30 minutes. See [ADR-0009](./adr/0009-approvals-by-retry.md). The hold-and-wait flow below is the target design for later.

- The gateway inserts an `approvals` row:
  - masked arguments;
  - `args_hash`;
  - required approver roles;
  - expiry.
- The worker posts a Slack message with Approve/Deny buttons. The console's Approvals inbox updates live via SSE.
- **Deciding** is a single atomic SQL statement, so if two approvers click at once, the first one wins:
  ```sql
  UPDATE approvals SET status = $2, approver_id = $3, decided_at = now(), comment = $4
  WHERE id = $1 AND status = 'pending' AND expires_at > now()
  RETURNING *;
  ```
  A `CHECK (approver_id <> requester_id)` constraint enforces **no self-approval** in the database itself, and the API checks the approver's role.
- A trigger runs `pg_notify('approval_decided', id)`. The gateway, which is holding the request, resumes.
- **Waiting:**
  - **Short:** the gateway holds the call for up to 60s, sending MCP `notifications/progress` if the client provided a progress token.
  - **Long:** if no decision arrives in time, the agent gets a clear result: *"Approval #A-123 is pending with @lead-payments. Ask me to retry once it's approved."* The retry matches by `args_hash`.

### 5.8 DLP (`libs/dlp`)

| Detector | Method | Default action |
|---|---|---|
| Private keys, AWS/GCP keys, GitHub tokens (`ghp_`, `github_pat_`), Slack tokens, JWTs | Regex (gitleaks-style rules) | Mask in results; **block** if found in outbound arguments |
| Email, Indian phone numbers | Regex | Mask (`a***@company.com`) |
| Credit card | Regex + **Luhn** check | Mask (`**** **** **** 4242`) |
| Aadhaar | 12 digits + **Verhoeff** checksum | Mask (`XXXX XXXX 1234`) |
| PAN | `[A-Z]{5}[0-9]{4}[A-Z]` | Mask |
| Custom org rules | Regex from the `dlp_rules` table | Configurable |

- DLP scans text content items and JSON (recursively).
- The audit log stores only the **types and counts** of findings, never the values.
- Policy `obligations.dlp = "strict"` turns on all detectors and masks whole columns named like `email`, `phone`, `aadhaar` or `pan`.

### 5.9 Taint tracking (stretch)

- When a tool marked `untrusted_output` (GitHub issue bodies, web fetch, tickets) returns content, the session is marked **tainted** (`agent_sessions.tainted_at`, plus the reason).
- For the rest of the session, high-risk actions (merge, write SQL, post to Slack) need approval. This blocks the classic prompt-injection chain: "read malicious issue → exfiltrate secrets".

### 5.10 Rate limits

- A token bucket per `(user, tool)` and per `(org)`, in Redis via `rate-limiter-flexible`.
- Limits come from the policy (e.g. `pgprod__query`: 30/min).
- Exceeding a limit is a denial with the reason `rate_limited` and is audited.

### 5.11 What the agent sees

Policy outcomes return a normal `CallToolResult` with `isError: true` and readable text, so the LLM can explain it to the user:

> Denied by AgentGate: `DELETE` on production requires the DBA role (policy "Prod DB write access"). Request temporary access: https://agentgate.company.com/access/request?tool=pgprod__query

Only auth failures use protocol-level errors (HTTP 401/403).

### 5.12 Latency budget (p95 target < 15 ms overhead)

| Step | Budget |
|---|---|
| JWT verify (cached JWKS) | < 1 ms |
| Policy evaluation (in memory) | < 1 ms |
| Rate limit (Redis round trip) | 1–2 ms |
| DLP scan (typical 10–50 KB result) | 2–5 ms |
| Audit insert (async, after response is queued) | 0 ms on the request path; 2–5 ms in the background |

**Audit durability:** to keep the 0 ms on the request path, the gateway writes audit rows through an in-process queue, flushed every 50 ms or every 100 rows. If a flush fails, it retries and logs to local disk.

---

## 6. Identity and access

### 6.1 Login flows (all via Keycloak)

| Who | Flow |
|---|---|
| Console users | Authorization code + PKCE (`angular-auth-oidc-client`) |
| MCP clients (VS Code, Claude, Cursor) | MCP OAuth: protected resource metadata → Keycloak → code + PKCE (dynamic client registration enabled in the realm) |
| CLI (`agentgate login`) | OAuth **device flow** (shows a code; user approves in the browser); token stored in the OS keychain |
| Internal bots | **Client credentials**; mapped to a `service_account` user with its own role |

Keycloak federates to Google Workspace or Microsoft Entra ID in a real company. In the demo, it holds the demo users itself.

### 6.2 Group → role sync

On every login, Keycloak `groups` claims (e.g. `/payments/developers`) map to `(team, role)` rows in `user_roles` with `source = 'sso'`.

This is how *"add to SSO group and it's done"* from the slide works. Grants with `source = 'manual'` (temporary access, exceptions) are kept separately.

### 6.3 Roles

- **Hierarchy:** `Intern ← Developer ← Lead Developer` (each role inherits its parent's permissions) via `roles.parent_role_id`, resolved with a recursive CTE.
- Separate branches: `Eng. Manager`, `DBA/SRE`, `Security Admin`.
- **Team scope:** a grant can be scoped to a team (`user_roles.team_id`). Policies use `team_is_owner`, which looks up `resource_owners`, e.g. repo `payments-api` → team Payments.
- **Temporary access:** an `access_requests` row is approved by a manager, which creates a `user_roles` row with `expires_at`.
  - Expiry is enforced at query time (`expires_at > now()`), so there's no window where expired access still works.
  - The worker sends an "access expired" notice and triggers `tools/list_changed`.

### 6.4 Console permissions (what each role sees in Angular)

| Screen | Intern / Dev | Lead | Manager | DBA/SRE | Security Admin |
|---|---|---|---|---|---|
| My access & connect | ✔ | ✔ | ✔ | ✔ | ✔ |
| Request access | ✔ | ✔ | ✔ | ✔ | ✔ |
| My activity | ✔ | ✔ | ✔ | ✔ | ✔ |
| Team activity / audit | – | team | team | team | all |
| Approvals inbox | – | merges | access requests | DB actions | all |
| Dashboard | – | team | team | team | org |
| Servers & tools | – | view | view | view | manage |
| Policies, matrix, simulator | – | view | view | view | manage |
| Users, teams, roles | – | – | team (view) | – | manage |
| DLP rules, alerts, settings | – | – | – | alerts | manage |

Angular hides what you can't use, but the API enforces every rule (`@RequirePermission('policies:write')` guard + RLS). The UI is never the security boundary.

---

## 7. Database design (PostgreSQL)

### 7.1 Main entities

```mermaid
erDiagram
  orgs ||--o{ users : has
  orgs ||--o{ teams : has
  orgs ||--o{ roles : defines
  roles ||--o{ roles : "parent_role_id"
  users ||--o{ user_roles : granted
  roles ||--o{ user_roles : in
  teams ||--o{ user_roles : "scoped to"
  teams ||--o{ team_members : has
  users ||--o{ team_members : in
  teams ||--o{ resource_owners : owns
  orgs ||--o{ mcp_servers : registers
  mcp_servers ||--o{ server_credentials : uses
  mcp_servers ||--o{ tools : exposes
  tools ||--o{ tool_versions : history
  orgs ||--o{ policies : has
  policies ||--o{ policy_versions : history
  users ||--o{ agent_sessions : opens
  agent_sessions ||--o{ audit_events : produces
  users ||--o{ approvals : requests
  users ||--o{ access_requests : requests
  orgs ||--o{ dlp_rules : has
  orgs ||--o{ alerts : raises
```

### 7.2 Core tables (abridged DDL)

```sql
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TYPE decision_t   AS ENUM ('allow','deny','require_approval','approved','rate_limited','error');
CREATE TYPE tool_status  AS ENUM ('pending_review','active','changed_pending_review','disabled');
CREATE TYPE approval_st  AS ENUM ('pending','approved','denied','expired');

CREATE TABLE orgs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, slug text UNIQUE NOT NULL,
                   created_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs,
  sso_subject text NOT NULL, email citext NOT NULL, display_name text NOT NULL,
  kind text NOT NULL DEFAULT 'human' CHECK (kind IN ('human','service')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  last_login_at timestamptz,
  UNIQUE (org_id, sso_subject), UNIQUE (org_id, email)
);

CREATE TABLE teams (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES orgs,
                    name text NOT NULL, parent_team_id uuid REFERENCES teams, UNIQUE (org_id, name));
CREATE TABLE team_members (team_id uuid REFERENCES teams ON DELETE CASCADE, user_id uuid REFERENCES users ON DELETE CASCADE,
                           PRIMARY KEY (team_id, user_id));

CREATE TABLE roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES orgs,
  key text NOT NULL, name text NOT NULL, parent_role_id uuid REFERENCES roles,
  UNIQUE (org_id, key), CHECK (parent_role_id <> id)
);

CREATE TABLE user_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  role_id uuid NOT NULL REFERENCES roles,
  team_id uuid REFERENCES teams,                       -- NULL = org-wide
  source text NOT NULL CHECK (source IN ('sso','manual','access_request')),
  granted_by uuid REFERENCES users, reason text,
  granted_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz, revoked_at timestamptz,
  CHECK (expires_at IS NULL OR expires_at > granted_at)
);
CREATE INDEX ON user_roles (user_id) WHERE revoked_at IS NULL;

CREATE TABLE resource_owners (                        -- team scoping: repo/schema/project → team
  org_id uuid NOT NULL, server_id uuid NOT NULL, resource text NOT NULL, team_id uuid NOT NULL REFERENCES teams,
  PRIMARY KEY (server_id, resource)
);

CREATE TABLE mcp_servers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES orgs,
  name text NOT NULL, prefix text NOT NULL CHECK (prefix ~ '^[a-z][a-z0-9]{1,15}$'),
  transport text NOT NULL CHECK (transport IN ('http','stdio')),
  config jsonb NOT NULL,                              -- {url} or {command,args,image}
  environment text NOT NULL CHECK (environment IN ('dev','staging','prod')),
  status text NOT NULL DEFAULT 'unknown', last_health_at timestamptz,
  UNIQUE (org_id, prefix)
);

CREATE TABLE server_credentials (                     -- envelope-encrypted; API can write, only gateway can read
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), server_id uuid NOT NULL REFERENCES mcp_servers ON DELETE CASCADE,
  kind text NOT NULL,                                 -- 'bearer','env','oauth_client'
  ciphertext bytea NOT NULL, iv bytea NOT NULL, auth_tag bytea NOT NULL,
  wrapped_dek bytea NOT NULL, key_version int NOT NULL,
  hint text,                                          -- e.g. 'ghp_…9fA2' for display only
  created_by uuid REFERENCES users, rotated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE tools (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), server_id uuid NOT NULL REFERENCES mcp_servers ON DELETE CASCADE,
  upstream_name text NOT NULL, description text, input_schema jsonb NOT NULL, annotations jsonb,
  definition_hash text NOT NULL, approved_hash text,
  status tool_status NOT NULL DEFAULT 'pending_review',
  risk_level text NOT NULL DEFAULT 'medium' CHECK (risk_level IN ('low','medium','high','critical')),
  untrusted_output boolean NOT NULL DEFAULT false, timeout_ms int NOT NULL DEFAULT 30000,
  first_seen_at timestamptz NOT NULL DEFAULT now(), last_seen_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (server_id, upstream_name)
);
CREATE TABLE tool_versions (tool_id uuid REFERENCES tools ON DELETE CASCADE, definition_hash text,
                            definition jsonb NOT NULL, seen_at timestamptz NOT NULL DEFAULT now(),
                            PRIMARY KEY (tool_id, definition_hash));

CREATE TABLE policies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES orgs,
  name text NOT NULL, description text,
  effect text NOT NULL CHECK (effect IN ('allow','deny','require_approval')),
  priority int NOT NULL DEFAULT 0,
  subjects jsonb NOT NULL, resources jsonb NOT NULL, conditions jsonb, approval jsonb, obligations jsonb,
  enabled boolean NOT NULL DEFAULT true, version int NOT NULL DEFAULT 1,
  updated_by uuid REFERENCES users, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE policy_versions (policy_id uuid, version int, snapshot jsonb NOT NULL, changed_by uuid,
                              changed_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (policy_id, version));

CREATE TABLE agent_sessions (
  id uuid PRIMARY KEY, org_id uuid NOT NULL, user_id uuid NOT NULL REFERENCES users,
  client_name text, client_version text, ip inet,
  started_at timestamptz NOT NULL DEFAULT now(), last_seen_at timestamptz NOT NULL DEFAULT now(), ended_at timestamptz,
  tainted_at timestamptz, taint_reason text
);

CREATE TABLE approvals (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, org_id uuid NOT NULL,
  requester_id uuid NOT NULL REFERENCES users, session_id uuid REFERENCES agent_sessions,
  tool_id uuid NOT NULL REFERENCES tools, policy_id uuid REFERENCES policies,
  args_redacted jsonb NOT NULL, args_hash text NOT NULL,
  approver_roles text[] NOT NULL,
  status approval_st NOT NULL DEFAULT 'pending',
  approver_id uuid REFERENCES users, comment text,
  created_at timestamptz NOT NULL DEFAULT now(), decided_at timestamptz, expires_at timestamptz NOT NULL,
  valid_until timestamptz,                            -- how long an approval can be reused for a retry
  CONSTRAINT no_self_approval CHECK (approver_id IS NULL OR approver_id <> requester_id)
);
CREATE INDEX ON approvals (org_id, status, created_at DESC);
CREATE INDEX ON approvals (requester_id, tool_id, args_hash) WHERE status = 'approved';

CREATE TABLE access_requests (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, org_id uuid NOT NULL,
  requester_id uuid NOT NULL REFERENCES users, role_id uuid NOT NULL REFERENCES roles, team_id uuid REFERENCES teams,
  reason text NOT NULL, duration interval NOT NULL CHECK (duration <= interval '7 days'),
  status approval_st NOT NULL DEFAULT 'pending', approver_id uuid REFERENCES users, decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (approver_id IS NULL OR approver_id <> requester_id)
);

CREATE TABLE dlp_rules (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL, name text NOT NULL,
                        pattern text NOT NULL, validator text, action text NOT NULL CHECK (action IN ('mask','block')),
                        enabled boolean NOT NULL DEFAULT true);
CREATE TABLE alerts (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, org_id uuid NOT NULL, rule text NOT NULL,
                     severity text NOT NULL, details jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
                     acknowledged_by uuid, acknowledged_at timestamptz);
```

### 7.3 Audit log: partitioned, hash-chained, append-only

```sql
CREATE TABLE audit_events (
  id bigint GENERATED ALWAYS AS IDENTITY,
  ts timestamptz NOT NULL DEFAULT now(),
  org_id uuid NOT NULL, session_id uuid, user_id uuid NOT NULL, roles_snapshot text[] NOT NULL,
  server_id uuid, tool_name text NOT NULL, args_redacted jsonb, args_hash text,
  decision decision_t NOT NULL, policy_id uuid, reason text,
  approval_id bigint, latency_ms int, upstream_ms int, upstream_error text,
  dlp_findings jsonb,                                 -- {"email":3,"aadhaar":1}; never the values
  chain_seq bigint NOT NULL, prev_hash text NOT NULL, hash text NOT NULL,
  PRIMARY KEY (id, ts)
) PARTITION BY RANGE (ts);

CREATE TABLE audit_events_2026_12 PARTITION OF audit_events
  FOR VALUES FROM ('2026-12-01') TO ('2027-01-01');   -- worker pre-creates the next 2 months

CREATE INDEX ON audit_events (org_id, ts DESC);
CREATE INDEX ON audit_events (org_id, user_id, ts DESC);
CREATE INDEX ON audit_events (org_id, decision, ts DESC) WHERE decision <> 'allow';   -- partial: denials/approvals
CREATE INDEX ON audit_events (org_id, chain_seq);
CREATE INDEX ON audit_events USING brin (ts);                                         -- cheap for large partitions

-- one row per org holding the latest hash; row lock serialises the chain per org
CREATE TABLE audit_chain_head (org_id uuid PRIMARY KEY, seq bigint NOT NULL DEFAULT 0,
                               hash text NOT NULL DEFAULT repeat('0', 64));

CREATE FUNCTION audit_chain() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE h audit_chain_head%ROWTYPE;
BEGIN
  SELECT * INTO h FROM audit_chain_head WHERE org_id = NEW.org_id FOR UPDATE;
  NEW.chain_seq := h.seq + 1;
  NEW.prev_hash := h.hash;
  NEW.hash := encode(digest(concat_ws('|', NEW.prev_hash, NEW.chain_seq, NEW.org_id,
                 (extract(epoch FROM NEW.ts) * 1e6)::bigint, NEW.user_id, NEW.tool_name,
                 NEW.decision, NEW.policy_id, NEW.args_hash, NEW.dlp_findings::text), 'sha256'), 'hex');
  UPDATE audit_chain_head SET seq = NEW.chain_seq, hash = NEW.hash WHERE org_id = NEW.org_id;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_audit_chain BEFORE INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION audit_chain();
```

- **Tamper evidence:** `verify_audit_chain(org_id, from_seq, to_seq)` recomputes the hashes in `chain_seq` order and returns the first broken link. The worker runs it nightly, and the console shows a "Chain verified ✔" badge.
  - The chain uses `chain_seq` (assigned under the lock), not `id`, because ids can be assigned out of order under concurrency.
- **Append-only:** app roles get `INSERT, SELECT` only. `UPDATE`/`DELETE` are revoked, and a `BEFORE UPDATE OR DELETE` trigger raises an exception as a second guard.
- **Retention:**
  - old partitions are **detached** (instant, unlike `DELETE`), exported to compressed CSV/Parquet and dropped after the retention period (e.g. 400 days);
  - the export's final hash is stored so the chain can still be verified.

### 7.4 Multi-tenancy with row-level security

```sql
ALTER TABLE policies ENABLE ROW LEVEL SECURITY;   -- same for every org-scoped table
CREATE POLICY org_isolation ON policies
  USING (org_id = current_setting('app.org_id')::uuid)
  WITH CHECK (org_id = current_setting('app.org_id')::uuid);
```

- Every request runs `SELECT set_config('app.org_id', $1, true)` inside its transaction; a Drizzle transaction wrapper does this automatically.
- If the application forgets an `org_id` filter, Postgres still won't return another company's rows.
- **Optional:** a second RLS policy on `audit_events` uses `app.viewer_id` and a `visible_user_ids(viewer)` SQL function, so managers see only their team's audit data, enforced in the DB.

### 7.5 Least-privilege database roles

Core runs one `server` app ([ADR-0010](./adr/0010-single-server-app.md)) with a single application role (`ag_app`) that cannot `UPDATE`/`DELETE` audit rows. The gateway/API role split below applies once gateway-only instances are deployed separately (`AG_MODULES=gateway`).

| DB role | Used by | Grants |
|---|---|---|
| `ag_owner` | migrations only | Owns everything |
| `ag_gateway` | gateway | `SELECT` on config tables. **`SELECT` on `server_credentials`.** `INSERT` audit/sessions/approvals; `UPDATE` sessions |
| `ag_api` | API | CRUD on config. **`INSERT/UPDATE` on `server_credentials` but no `SELECT` on `ciphertext`/`wrapped_dek`** (column-level grants; the API can't read secrets back). `SELECT` on audit; no `UPDATE`/`DELETE` |
| `ag_worker` | worker | `SECURITY DEFINER` functions for partition creation, MV refresh and chain verification |
| `ag_readonly` | BI / reporting | `SELECT` on views only |

### 7.6 Key queries

**Effective roles (inheritance + team scope + expiry)**, a recursive CTE:

```sql
WITH RECURSIVE eff AS (
  SELECT r.id, r.key, r.parent_role_id, ur.team_id
  FROM user_roles ur JOIN roles r ON r.id = ur.role_id
  WHERE ur.user_id = $1 AND ur.revoked_at IS NULL AND (ur.expires_at IS NULL OR ur.expires_at > now())
  UNION
  SELECT p.id, p.key, p.parent_role_id, eff.team_id
  FROM roles p JOIN eff ON p.id = eff.parent_role_id
)
SELECT DISTINCT key, team_id FROM eff;
```

**"Who can access production?"**
- The view `v_effective_grants` expands every active user's effective roles.
- The API joins this with compiled policies (via `policy-engine`) to produce the access matrix and the who-can-access screen.

**Audit explorer** uses **keyset pagination** instead of `OFFSET`, so it stays fast with millions of rows:

```sql
SELECT ... FROM audit_events
WHERE org_id = $1 AND ts BETWEEN $2 AND $3 AND ($4::uuid IS NULL OR user_id = $4)
  AND (ts, id) < ($cursor_ts, $cursor_id)
ORDER BY ts DESC, id DESC LIMIT 50;
```

### 7.7 Views and materialized views (dashboards)

| Object | Content | Refresh |
|---|---|---|
| `mv_tool_usage_hourly` | calls, denials, p95 latency per org/tool/hour | `REFRESH MATERIALIZED VIEW CONCURRENTLY` every 5 min (worker) |
| `mv_denials_by_role_daily` | denials per role/reason/day | every 15 min |
| `mv_user_activity_daily` | calls per user/day (anomaly baseline) | hourly |
| `v_effective_grants` | user → role → team incl. inherited | live view |
| `v_pending_work` | pending approvals + access requests per approver role | live view |

Each materialized view has a unique index so it can be refreshed concurrently, without blocking readers.

### 7.8 Database events (LISTEN/NOTIFY)

| Channel | Fired by trigger on | Listener → action |
|---|---|---|
| `config_changed` | `policies`, `roles`, `user_roles`, `tools`, `mcp_servers` | Gateway rebuilds its policy index and sends `tools/list_changed` to affected sessions |
| `approval_decided` | `approvals` status change | Gateway resumes held calls; API pushes SSE |
| `access_changed` | `access_requests` approved | Worker sends Slack DM to the requester |

Policy changes are also versioned by a trigger: `AFTER UPDATE ON policies` inserts a `policy_versions` snapshot, so the console can show who changed what, with a diff.

### 7.9 Redis keys

| Key | Use |
|---|---|
| `rl:{org}:{user}:{tool}` | Rate-limit buckets |
| `jwks:{issuer}` | Cached signing keys |
| `live:{org}` (pub/sub) | Gateway publishes audit summaries → API SSE to browsers |
| `bull:*` | BullMQ job queues |

Redis holds no source-of-truth data. Losing it only resets rate limits and caches.

### 7.10 Migrations and seed

- Drizzle schema for TypeScript types; `drizzle-kit` generates the base migrations.
- Hand-written `.sql` migrations add RLS, triggers, functions, partitions, MVs and grants.
- **Seed script:**
  - demo org, 6 roles with hierarchy, teams Payments and Platform, 8 demo users (one per role plus extras);
  - 3 MCP servers and the policy set from the role matrix;
  - 30 days of generated audit data, so the dashboards look alive.

---

## 8. Control-plane API (`/api/v1`, NestJS)

| Area | Endpoints |
|---|---|
| Me | `GET /me` (profile, effective roles, console permissions) · `GET /me/access` · `GET /me/connect-config?client=vscode\|cursor\|claude` |
| Users / teams / roles | `GET/PATCH /users` · `POST /users/:id/grants` `{roleId, teamId, expiresAt, reason}` · `DELETE /users/:id/grants/:grantId` · CRUD `/teams` · `GET /roles/tree` · CRUD `/roles` |
| Servers | CRUD `/servers` · `PUT /servers/:id/credentials` (write-only) · `POST /servers/:id/test` · `POST /servers/:id/sync-tools` · `GET /servers/:id/health` |
| Tools | `GET /tools?serverId=&status=` · `PATCH /tools/:id` (risk, untrusted, timeout, enable) · `GET /tools/:id/versions` · `POST /tools/:id/approve-definition` |
| Policies | CRUD `/policies` · `GET /policies/:id/versions` · `POST /policies/simulate` · `POST /policies/validate` |
| Access views | `GET /access/matrix` · `PUT /access/matrix/cell` (generates or edits the underlying policy) · `GET /access/who-can?toolId=` · `GET /access/effective?userId=` |
| Approvals | `GET /approvals?status=&mine=` · `POST /approvals/:id/approve` · `POST /approvals/:id/deny` |
| Access requests | `POST /access-requests` · `GET /access-requests` · `POST /access-requests/:id/approve\|deny` |
| Audit | `GET /audit?filters&cursor` · `GET /audit/:id` · `GET /audit/export.csv` (streamed) · `POST /audit/verify` |
| Stats | `GET /stats/overview` · `GET /stats/usage?range=` · `GET /stats/denials` · `GET /stats/top-tools` |
| DLP / alerts | CRUD `/dlp-rules` · `POST /dlp-rules/test` · `GET /alerts` · `POST /alerts/:id/ack` |
| Live | `GET /stream` (SSE: `audit.created`, `approval.created`, `approval.decided`, `alert.created`, `config.changed`) |
| Integrations | `POST /integrations/slack/interactions` (signature-verified) |

- Request and response bodies are Zod schemas from `libs/contracts`, so Angular imports the same types.
- An OpenAPI spec is generated automatically (`nestjs-zod` + Swagger) for docs.
- **Validation:** policy JSON is validated by Zod and then compiled by `policy-engine`, so broken policies (e.g. an invalid regex) are rejected at save time, never at enforcement time.

---

## 9. Angular admin console

### 9.1 Technical choices

- **Components and change detection:**
  - standalone components only;
  - **signals** for state, with `computed`/`effect`;
  - **zoneless** change detection;
  - built-in control flow (`@if`, `@for`) and `@defer` for heavy charts.
- **Routing:** lazy-loaded feature routes (`loadComponent` / `loadChildren`), with functional `canMatch` guards based on `/me` permissions.
- **State and data loading:**
  - **NgRx SignalStore** per feature (approvals, audit, policies);
  - `rxMethod` for HTTP and `toSignal` for streams.
- **HTTP:** functional interceptors for the auth token, a correlation id and errors (shown as snack-bar messages, with a 401 → re-login).
- **Forms:** typed reactive forms. The policy builder uses a `FormArray` of conditions, with a "View JSON" toggle using the Monaco editor (`ngx-monaco-editor-v2`) for power users.
- **Live updates:** `LiveEventsService` wraps `EventSource('/api/v1/stream')` in an Observable, with auto-reconnect and `Last-Event-ID`. Stores subscribe to the events they care about.
- **Permissions in templates:** an `*agHasPermission="'policies:write'"` structural directive hides controls the user can't use.
- **UI:**
  - Angular Material 3 with a custom theme (primary `#F26323`, tertiary `#FFA737`, neutral `#474C53`), so it matches the In Time Tec deck;
  - dark mode;
  - CDK virtual scroll for the audit table.
- **Visual theme ("Liquid Glass"):** inspired by Apple's Liquid Glass material. Tokens live in `libs/web/ui/src/lib/theme/tokens.css`:
  - translucent glass surfaces (`backdrop-filter` blur + saturation) with a specular rim and a pointer-following highlight, over a soft, diffused pastel canvas (warm peach complemented by sky blue and lilac) in light mode and a subtly tinted one in dark mode;
  - light/dark via `light-dark()`; it follows the OS by default and the top-bar button flips light/dark in one click (`Appearance` service, stored in `localStorage`; picking the OS appearance goes back to following the OS);
  - adaptive navigation: links stay in the bar when they fit, move to their own row when they don't, and open from a Menu button in the bar on small screens (together with the account details and Sign out), so no link is ever hidden;
  - roles page: current policies are a compact, filterable list with readable rule chips and a bin button that asks for a second press before removing;
  - long sections (effective tool policies, role catalog, users, servers, discovered tools, access requests) show a count badge and, once they hold more than 5 items, a filter box; effective policies use the same compact card list, and every table scrolls inside its card with a sticky header;
  - spring motion (`linear()` spring easings): a floating capsule nav whose glass lens stretches between links, a bar that condenses on scroll, staggered content entrances, spring button presses and route cross-fades via the View Transitions API;
  - honours `prefers-reduced-motion`, `prefers-reduced-transparency` and `prefers-contrast: more`, with opaque fallbacks when `backdrop-filter` is unsupported.
- **Accessibility:** Material's a11y features, colour is never the only signal (decision badges have icon + text), keyboard shortcuts in the approvals inbox (`A` approve, `D` deny).

### 9.2 Folder structure

The console is split into Nx libraries rather than folders inside `apps/web` (see [Architecture.md §6](./Architecture.md#6-frontend-architecture) and [ADR-0007](./adr/0007-centralized-design-system.md)). `apps/web` only holds the root component, routes and providers.

```
libs/web/
├─ ui/                 design system: Material 3 theme, design tokens, ag-* components
│                      (decision-badge, risk-chip, role-chip, json-viewer, diff-viewer, empty-state,
│                      page-header, table, dialog, time-ago pipe) — the only lib importing Material
├─ core/
│  ├─ auth/            auth state, auth.guard.ts, role.guard.ts, has-role.directive.ts
│  ├─ http/            auth.interceptor.ts, correlation-id.interceptor.ts, error.interceptor.ts
│  ├─ live/            (Complexity 1) live-events.service.ts (SSE → Observable)
│  └─ layout/          shell (side nav filtered by role, top bar, pending-approvals badge)
└─ <domain>/           each with feature/ (pages), data-access/ (API client + SignalStore), optional ui/
   ├─ auth/            login, change password                                   (core)
   ├─ my-access/       what I can do, agent tokens, connect snippet, my activity (core)
   ├─ dashboard/       KPI cards, top tools, recent activity                    (core)
   ├─ approvals/       inbox, detail drawer, history                            (core)
   ├─ audit/           explorer (filters, virtual table), event detail          (core)
   ├─ servers/         list, register wizard, server detail, tools tab          (core)
   ├─ roles/           roles tree, permissions + argument rules                 (core)
   ├─ users/           users, role assignment                                   (core)
   ├─ access-requests/ (Complexity 1)
   ├─ policies/        (Complexity 1) builder, version history + diff, simulator
   ├─ access-matrix/   (Complexity 2) role × resource grid
   ├─ dlp/             (Complexity 1) rules list, rule tester
   ├─ alerts/          (Complexity 3)
   └─ settings/        (Complexity 1+) org, Slack integration, retention
```

### 9.3 Key screens

1. **Dashboard:**
   - KPI cards: calls today, % denied, pending approvals, active agent sessions, DLP masks today.
   - Charts: calls over time (stacked by decision), denials by role, top tools, p95 gateway latency.
   - A live feed of the last 20 calls.
2. **My access:** for every user, including interns.
   - The tools you can use, grouped by server: ✔ allowed, ⏳ needs approval, ✖ not allowed (with a "Request" button).
   - A **connect wizard**: pick VS Code / Cursor / Claude, then copy a one-line config or press "Open in VS Code" (deep link).
3. **Approvals inbox:**
   - Pending cards: who, which tool, masked arguments (SQL highlighted), the policy that triggered it, session taint warning, time left.
   - Approve/Deny with a comment; updates live.
4. **Audit explorer:**
   - Filters: user, team, server, tool, decision, date range, "only DLP hits".
   - The virtual-scroll table opens a detail drawer with the full event, policy link, approval link and hash.
   - A "Verify chain" button and CSV export.
5. **Register MCP server wizard:**
   1. Transport (HTTP URL or stdio command/image).
   2. Credentials (write-only field).
   3. Environment (dev/staging/prod) and owner team.
   4. Test connection, which lists the discovered tools.
   5. Set risk levels and approve the tools.
6. **Tool change review:** a side-by-side diff of the old and new definition, with *Approve new version* / *Keep disabled* buttons.
7. **Policy builder + simulator:**
   - The builder is a form: who (roles/teams/users) → which tools (server + glob) → conditions → effect → approval settings → obligations.
   - The simulator panel: pick a user + tool, type arguments, and see the decision with the matching policies highlighted.
8. **Access matrix:**
   - A grid of roles × resource groups, like slide 7. Click a cell to change the level (No / Read / Write / Needs approval / Full).
   - The policies it generates are shown before saving.
9. **Directory:**
   - Users with their effective roles (inherited ones shown faded).
   - A grant dialog with an optional expiry ("2 hours", "1 day").
   - A role hierarchy tree.

### 9.4 Example: approvals store

```ts
export const ApprovalsStore = signalStore(
  { providedIn: 'root' },
  withState({ items: [] as Approval[], loading: false }),
  withComputed(({ items }) => ({
    pending: computed(() => items().filter(a => a.status === 'pending')),
  })),
  withMethods((store, api = inject(ApprovalsApi), live = inject(LiveEventsService)) => ({
    load: rxMethod<void>(pipe(
      tap(() => patchState(store, { loading: true })),
      switchMap(() => api.list({ status: 'pending' })),
      tap(items => patchState(store, { items, loading: false })),
    )),
    decide: rxMethod<{ id: number; approve: boolean; comment?: string }>(pipe(
      concatMap(d => api.decide(d.id, d.approve, d.comment)),
      tap(updated => patchState(store, { items: store.items().map(a => a.id === updated.id ? updated : a) })),
    )),
    listen: rxMethod<void>(pipe(
      switchMap(() => live.on(['approval.created', 'approval.decided'])),
      tap(evt => patchState(store, { items: upsert(store.items(), evt.data) })),
    )),
  })),
  withHooks({ onInit: store => { store.load(); store.listen(); } }),
);
```

---

## 10. Worker jobs (BullMQ, repeatable)

| Job | Schedule | What it does |
|---|---|---|
| `notify-approval` | on event | Posts the Slack message with buttons; DMs the requester when decided |
| `expire-grants` | every 1 min | Marks expired approvals/requests; notifies users; emits `config_changed` |
| `refresh-mvs` | 5–60 min | `REFRESH MATERIALIZED VIEW CONCURRENTLY ...` |
| `partitions` | daily | Creates the next 2 monthly audit partitions; detaches/exports expired ones |
| `tool-drift` | every 15 min | Re-lists upstream tools, compares hashes, flags changes, raises alerts |
| `anomalies` | every 5 min | Rules: denial bursts (> 10 in 5 min per user), off-hours prod access, unusual call volume vs. 14-day baseline, repeated DLP blocks |
| `verify-chain` | nightly | `verify_audit_chain` per org; critical alert if broken |

---

## 11. CLI (`apps/cli`, published as `agentgate` on npm)

| Command | What it does |
|---|---|
| `npx agentgate login` | Device-flow login; token in OS keychain |
| `npx agentgate config vscode\|cursor\|claude` | Writes the MCP config entry pointing to the gateway |
| `npx agentgate connect` | stdio ↔ HTTPS bridge for clients that only support stdio. Uses the SDK's `StdioServerTransport` on one side, `StreamableHTTPClientTransport` on the other, and refreshes tokens automatically |
| `npx agentgate whoami` / `access` | Shows the user's roles and allowed tools in the terminal |

---

## 12. Security design

| Threat | Mitigation |
|---|---|
| Agent bypasses the gateway | Credentials exist only in the gateway; DB/firewall allow only the gateway's IP; managed client config restricts allowed MCP servers |
| Stolen agent token | Short-lived JWTs (5–15 min) + refresh; audience bound to the gateway; disable the user in SSO to kill all sessions |
| Destructive actions | Argument-aware policies (SQL parsing) + approvals + no self-approval (DB constraint) |
| Prompt injection → exfiltration | Taint tracking; DLP blocks secrets in outbound arguments; high-risk tools need approval after untrusted input |
| Tool definition tampering (rug pull) | Definition hashing + pinning + review diff |
| Secrets at rest | AES-256-GCM envelope encryption; master key from env/KMS; key versioning and rotation; API can't read secrets back |
| Cross-tenant data access | Postgres RLS on every org table |
| Audit tampering | Hash chain + append-only grants + trigger guard + nightly verification |
| Console abuse | Server-side permission guards, CSRF-safe token auth, strict CSP from nginx, rate limits on the API |
| Sensitive data in logs | Arguments stored redacted; DLP findings stored as counts only |

---

## 13. Deployment

**docker-compose (dev and demo):**
- `postgres`, `redis`, `keycloak` (imports `realm-agentgate.json`);
- `server` (gateway + console API modules), `worker`, `web` (nginx);
- `demo-mcp-postgres`, `demo-mcp-tickets`, and a sample `shop` database with fake customer data (to show masking).

One command, `docker compose up`, starts the whole system with seeded data.

**Environment variables (main):**
- `AG_DATABASE_URL` (core: one app role); `DATABASE_URL_GATEWAY`, `DATABASE_URL_API`, `DATABASE_URL_WORKER` once deployments are split (each uses a different DB role);
- `REDIS_URL`, `OIDC_ISSUER`, `OIDC_AUDIENCE`;
- `AGENTGATE_MASTER_KEY` (32 bytes, base64);
- `SLACK_BOT_TOKEN`, `SLACK_SIGNING_SECRET`;
- `PUBLIC_GATEWAY_URL`, `PUBLIC_WEB_URL`.

**Production notes:**
- Gateway behind a load balancer with sticky routing on the `Mcp-Session-Id` header.
- Managed Postgres with PITR backups and a read replica for the audit explorer and dashboards.
- Kubernetes Helm chart (stretch).

---

## 14. Testing

Development is test-first (TDD). Testing rules, file suffixes, fakes vs mocks and coverage gates are in [Engineering-Conventions.md §5](./Engineering-Conventions.md#5-testing-tdd).

| Level | What | Tool |
|---|---|---|
| Unit | Policy engine (role matrix as table-driven test, every operator, combination order, taint upgrade), use cases with in-memory fakes, DLP detectors (Luhn, Verhoeff, PAN), crypto | Vitest |
| DB | Migrations, RLS isolation (org A can't read org B), no-self-approval constraint, hash-chain trigger + verify detects an edited row, recursive role query, partition routing | Vitest + Testcontainers (real Postgres) |
| Gateway integration | A real MCP client (SDK) → gateway → demo MCP servers: allow, deny, approval, masking, list filtering, list_changed after a role change | Vitest + Testcontainers |
| API | Permission guards per role, keyset pagination, simulator | Supertest |
| Angular | Components and stores (signals), guards, directive | Vitest + Angular Testing Library |
| E2E | Login as each demo role; approval flow end to end; register server wizard | Playwright |
| Load | 200 concurrent sessions, measure p95 overhead (target < 15 ms) | k6 |

---

## 15. Build plan (full target design, 10 weeks, adjust to the program timeline)

> The **active, core-first plan** is [Build-Plan.md](./Build-Plan.md) (phases with test-based exit criteria). The table below is the original week-by-week outline for the full target design, kept for reference.

| Week | Deliverable |
|---|---|
| 1 | Nx monorepo, docker-compose, Keycloak realm, DB schema + migrations + seed |
| 2 | Gateway passthrough: MCP endpoint, OAuth, aggregation and naming, upstream connectors, basic audit |
| 3 | Roles: hierarchy, team scope, effective roles query, list filtering; Angular shell, login, **My access** |
| 4 | Policy engine v1 (allow/deny + conditions); **Audit explorer**; **Servers & tools** screens |
| 5 | Approvals (gateway hold + LISTEN/NOTIFY) + **Approvals inbox** + Slack buttons |
| 6 | DLP library + obligations; rate limits; **Policy builder + simulator** |
| 7 | Hash chain + verify; partitions + retention job; RLS + DB roles; **Dashboard** with MVs and live SSE |
| 8 | Temporary access requests; **Access matrix**; **Directory** |
| 9 | Tool pinning + review diff; taint tracking; anomaly alerts; CLI bridge |
| 10 | Hardening, load test, E2E tests, docs, demo rehearsal |

**If time is short, cut in this order:** CLI → taint → anomalies → access matrix editing (keep it read-only).

---

## 16. Demo script (5 minutes)

1. **Priya (Intern)** asks Copilot to "show me the latest users in prod".
   - Denied, with the reason and a request link. She requests 2-hour read access.
2. **Manager** approves in Slack.
   - Priya retries and the result comes back with emails/Aadhaar **masked**. The dashboard ticks live.
3. **Rahul (Developer)** asks the agent to merge his PR to main.
   - The call is held, and the **Lead** gets the approval. Rahul tries to approve it himself and is blocked (no self-approval).
4. **DBA** runs `DELETE FROM orders WHERE ...`.
   - Needs a second approval. Approved, then executed.
5. **Security Admin** opens the audit explorer, filters denials and clicks **Verify chain** ✔.
   - Then the presenter edits one audit row in psql, clicks verify again, and it shows **broken at #1042**.
6. *(Stretch)* A tool's description changes upstream.
   - It disappears from agents, an alert fires, and the admin reviews the diff.

---

## 17. Risks and open decisions

| Risk / decision | Plan |
|---|---|
| MCP spec and SDK evolve quickly | Pin SDK versions; keep MCP handling in one gateway module; contract tests against demo servers |
| Some clients lack full MCP OAuth | CLI bridge handles auth for them |
| Keycloak dynamic client registration + audience config | Pre-register known clients (VS Code, CLI) in the realm export; enable DCR for others |
| Per-user upstream identity (GitHub sees the gateway's token, not the user's) | MVP: the gateway attributes calls in the audit log. Phase 3: per-user OAuth token vault |
| Policies become hard to understand | Simulator, access matrix view and "why was this denied" reason on every decision |
| Gateway becomes a single point of failure | Stateless design except sessions; 2+ `server` instances; policies cached in memory; gateway-only instances (`AG_MODULES=gateway`) if agent traffic needs isolation |
