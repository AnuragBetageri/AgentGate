# AgentGate: Engineering Architecture

How the code is organised so that it stays **modular, testable, SOLID and scalable**, and so several people can work on it in parallel without stepping on each other.

- **What** we build: `AgentGate-Project-Document.docx` (core scope, source of truth, maintained separately) and [App-Design.md](./App-Design.md) (full target design).
- **In what order:** [Build-Plan.md](./Build-Plan.md).
- **How we write code:** [Engineering-Conventions.md](./Engineering-Conventions.md).
- **Why we decided things:** [adr/](./adr/README.md).

---

## 1. Principles

1. **Core first.** Build the eight core features end to end before any Complexity 1–3 feature. Polish the UI/UX only where it comes naturally with a core screen.
2. **Modular monolith.** Use one repository and **one backend app** (`apps/server`) plus the static Angular console. Business logic lives in independent modules with explicit public APIs. Any module can be extracted into its own service later without a rewrite.
3. **Dependencies point inwards.** Domain logic is plain TypeScript with no framework, database or network code. Frameworks are details plugged in at the edges (hexagonal architecture / ports and adapters).
4. **Test-first.** Every behaviour starts as a failing test (see [ADR-0006](./adr/0006-tdd-and-testing-pyramid.md)).
5. **Secure by default.** Default deny, least privilege and no secrets in code or logs. Every authorization check happens on the server.
6. **Boundaries are enforced by tooling, not by memory.** Nx tags and ESLint rules fail the build when a boundary is crossed.

---

## 2. Deployables

```mermaid
flowchart LR
  AG[AI agents<br/>Copilot / Claude / Cursor] -->|MCP Streamable HTTP /mcp<br/>Bearer agent token| GW
  WEB[apps/web<br/>Angular console] -->|REST /api/v1<br/>JWT| API
  subgraph SRV[apps/server · one NestJS app]
    GW[mcp-proxy module<br/>MCP SDK · gateway]
    API[console HTTP modules<br/>identity, access, registry,<br/>approvals, audit]
    CORE[shared *CoreModules<br/>use cases + adapters]
    GW --> CORE
    API --> CORE
  end
  CORE --> PG[(PostgreSQL)]
  GW --> UP1[Upstream MCP<br/>HTTP]
  GW --> UP2[Upstream MCP<br/>stdio]
```

| App | Responsibility | Scales by |
|---|---|---|
| `apps/server` | One process with three route groups, each owned by a module: **`/mcp`** (gateway: authenticate the agent token, filter the tool list, evaluate policy, create/consume approvals, forward upstream, write the audit log), **`/api/v1`** (console REST: login, users, tokens, roles, servers, approvals, audit search, dashboard stats) and **`/healthz`** | Horizontal. Stateless JWT, and the MCP transport runs in **stateless** mode, so no sticky sessions are needed |
| `apps/web` | Angular SPA (static files behind nginx) | CDN/static |
| `apps/demo-mcp-*` | Small MCP servers used by tests and the demo. Not part of AgentGate: they stand in for external upstreams | n/a |

`apps/server` is a thin **composition root**. It imports Nest modules from `libs/server/*` and wires them together, and contains no logic of its own. Roles and functionality live in the modules, so people work in separate libraries without touching each other's code. See [ADR-0010](./adr/0010-single-server-app.md) (supersedes ADR-0003).

**Scaling path (only when needed):** run the same `server` image with a module selector (e.g. `AG_MODULES=gateway`) so agent traffic gets dedicated instances. Only the composition root changes; no module is rewritten.

Complexity 1–3 adds a `worker` app (notifications, expiry jobs), Redis and Keycloak behind existing ports, without changing the domain code.

---

## 3. Repository layout (Nx monorepo, pnpm)

```
agentgate/
├─ apps/
│  ├─ server/                  composition root: one NestJS app (/api/v1 + /mcp + /healthz)
│  ├─ web/                     composition root: Angular shell + routes
│  ├─ web-e2e/                 Playwright journeys
│  ├─ demo-mcp-postgres/       demo upstream: query, list_tables
│  └─ demo-mcp-tickets/        demo upstream: Jira-like tickets
├─ libs/
│  ├─ shared/
│  │  ├─ contracts/            Zod schemas + inferred types for every API/DTO, error codes
│  │  └─ util/                 tiny framework-free helpers (Clock, IdGenerator, assertNever, …)
│  ├─ server/
│  │  ├─ identity/             users, console login (JWT), password change, agent tokens
│  │  ├─ access/               roles, inheritance, permissions, effective-access queries
│  │  ├─ policy-engine/        PURE: evaluate(subject, tool, args) → ALLOW | DENY | APPROVAL_REQUIRED
│  │  ├─ registry/             MCP servers, encrypted credentials, tool discovery, enable/disable, risk
│  │  ├─ mcp-proxy/            gateway pipeline, tool aggregation/prefixing, upstream connectors
│  │  ├─ approvals/            approval requests, decide, consume once, expiry
│  │  ├─ audit/                audit writer, search, dashboard statistics
│  │  ├─ db/                   Drizzle client, schema (one file per module), SQL migrations, seed
│  │  ├─ crypto/               AES-256-GCM envelope encryption, token hashing
│  │  ├─ platform/             config (Zod-validated env), logging, error filter, health, auth guards
│  │  └─ testing/              Testcontainers Postgres, test data builders, in-memory fakes
│  └─ web/
│     ├─ ui/                   design system: theme, tokens, ag-* components (only lib importing Material)
│     ├─ core/                 auth state, interceptors, guards, app shell/layout
│     └─ <domain>/             auth, my-access, users, roles, servers, approvals, audit, dashboard
│        ├─ feature/           routed pages (smart components)
│        ├─ data-access/       API client + SignalStore
│        └─ ui/               (optional) presentational components specific to this domain
└─ tools/                      generators, scripts
```

Libraries are created **when they are first needed**, not all upfront.

---

## 4. Backend module anatomy (hexagonal)

Every `libs/server/<module>` has the same shape, so anyone can find their way around any module:

```
libs/server/approvals/src/
├─ index.ts                    PUBLIC API: the only file other libs may import
├─ domain/                     entities, value objects, domain errors, pure rules
│  ├─ approval.ts
│  └─ approval.spec.ts
├─ application/                use cases + ports (interfaces) the use cases need
│  ├─ ports/approval.repository.ts
│  ├─ decide-approval.use-case.ts
│  └─ decide-approval.use-case.spec.ts   (uses in-memory fakes)
├─ infrastructure/             adapters implementing ports (Drizzle, MCP SDK, crypto, clock)
│  ├─ drizzle-approval.repository.ts
│  └─ drizzle-approval.repository.int-spec.ts  (real Postgres via Testcontainers)
└─ interface/                  Nest wiring: controllers, DTO validation, module definitions
   ├─ approvals.controller.ts
   ├─ approvals-core.module.ts        providers only (imported by the gateway module and the HTTP module)
   └─ approvals-http.module.ts        console controllers under /api/v1 (imported by apps/server)
```

**Layer rules** (enforced by ESLint `no-restricted-imports` per folder):

| Layer | May import | Must not import |
|---|---|---|
| `domain` | `shared/util`, own domain | Nest, Drizzle, MCP SDK, `node:*` I/O, other modules |
| `application` | `domain`, ports, `shared/*`, other modules' **public API** | Nest controllers, Drizzle, concrete adapters |
| `infrastructure` | anything it adapts (Drizzle, SDKs), `application` ports | `interface` |
| `interface` | everything inside the module, `shared/contracts`, `server/platform` | other modules' internals |

### How SOLID maps to the code

| Principle | Where it shows up |
|---|---|
| **S**ingle responsibility | One use case per class (`CreateAgentToken`, `DecideApproval`, `RegisterServer`). Controllers only translate HTTP ↔ use case. |
| **O**pen/closed | Argument rules are strategies registered in a `RuleRegistry` (`SqlStatementRule`, `ArgEqualsRule`, `BranchRule`). New rules never modify the engine. Upstream transports (`http`, `stdio`) are strategies behind one `UpstreamConnector` port. |
| **L**iskov substitution | Every port has a Drizzle adapter and an in-memory fake that pass the **same shared contract test suite**. |
| **I**nterface segregation | Small ports: `AuditWriter` vs `AuditReader`, `ToolCatalog` vs `ToolAdmin`. The gateway depends only on the narrow read/write ports it needs. |
| **D**ependency inversion | Use cases depend on ports (abstract classes used as Nest DI tokens). Nest modules bind ports to adapters. Tests bind them to fakes. |

### Talking between modules

- Modules call each other only through the other module's `index.ts` (a facade or query service). They **never** import another module's internals and **never** query another module's tables.
- Each table belongs to exactly one module (`libs/server/db/src/schema/<module>.ts`). Only that module's repositories read or write it.
- Synchronous facade calls are enough for core. In-process domain events (`ToolCallDecided`, `ApprovalDecided`) are introduced only when a second consumer appears. They map naturally to a queue later.

---

## 5. The core request path (gateway)

```mermaid
sequenceDiagram
  participant Ag as Agent
  participant GW as mcp-proxy pipeline
  participant ID as identity
  participant RG as registry
  participant PE as policy-engine
  participant AP as approvals
  participant UP as Upstream MCP
  participant AU as audit
  Ag->>GW: tools/call pgprod__query {sql}
  GW->>ID: authenticate(agent token) → user (active?)
  GW->>RG: resolve("pgprod__query") → tool (enabled?)
  GW->>PE: evaluate(effective roles, tool, args)
  alt APPROVAL_REQUIRED
    GW->>AP: consumeApproved(user, tool, argsHash)?
    AP-->>GW: none → create PENDING #A-17
  end
  GW->>UP: forward (gateway-held credentials) if ALLOW
  GW->>AU: write(user, tool, decision, reason, latency)
  GW-->>Ag: result | clear denial | "approval #A-17 pending"
```

The pipeline is an ordered list of small **steps** (`AuthenticateStep`, `ResolveToolStep`, `AuthorizeStep`, `ApprovalStep`, `ForwardStep`, `AuditStep`), each with one job. Steps are unit-tested in isolation. Complexity 1 adds DLP masking or rate limiting as new steps without editing the existing ones.

---

## 6. Frontend architecture

- **Angular v21+:** standalone components, signals, zoneless, built-in control flow, lazy-loaded routes per domain.
- **Library types:**
  - `feature`: routed smart components that read from a store;
  - `data-access`: typed HTTP client built on `shared/contracts`, plus an NgRx SignalStore;
  - `ui`: presentational components, inputs/outputs only, no services.
- **Centralised theming (`libs/web/ui`):**
  - Angular Material 3 theme with In Time Tec colours, exposed as **design tokens** (CSS custom properties: colour, spacing, radius, typography, elevation) plus dark mode;
  - wrapper components with an `ag-` prefix (`ag-button`, `ag-table`, `ag-form-field`, `ag-dialog`, `ag-decision-badge`, `ag-risk-chip`, `ag-empty-state`, `ag-json-viewer`, `ag-page-header`);
  - **only `web/ui` may import `@angular/material`**. Feature code uses `ag-*` components and tokens. Changing the look is therefore a one-library change, and swapping the UI kit stays possible.
- **Cross-cutting (`libs/web/core`):** auth state (signal), JWT/correlation-id/error interceptors, role-based route guards, the `*agHasRole` directive, the app shell with side navigation.
- Server-side checks are the source of truth. Client-side guards only hide what a user can't use.

---

## 7. Data and persistence

- **PostgreSQL 17+** with **Drizzle ORM** for typed queries and **hand-written SQL migrations** for anything Drizzle can't express: the recursive role CTE, `CHECK` constraints, triggers, `LISTEN/NOTIFY`, partial indexes. See [ADR-0005](./adr/0005-drizzle-and-sql-migrations.md).
- **Concurrency correctness lives in the database:**
  - an approval is decided with a single conditional `UPDATE … WHERE status = 'PENDING' RETURNING *`;
  - approval consumption is `UPDATE … SET status = 'USED' WHERE status = 'APPROVED' AND args_hash = $1 …`;
  - no-self-approval is a `CHECK` constraint as well as a domain rule.
- **IDs:** UUIDv7 (time-ordered, index-friendly). **Timestamps:** `timestamptz`, always UTC.
- **Audit log:** append-only (no `UPDATE`/`DELETE` grants for the app role), indexed for its query patterns (`(occurred_at DESC)`, `(user_id, occurred_at DESC)`, `(decision, occurred_at DESC)`), and designed so range partitioning can be added in Complexity 2 without changing the code.
- **Permission cache:** the gateway keeps the compiled roles and permissions in memory. A trigger on `roles`, `role_permissions` and `user_roles` sends `pg_notify('access_changed')`, and the gateway rebuilds the cache. A short TTL is the fallback.

---

## 8. Scalability

| Concern | Core approach | Later (behind the same ports) |
|---|---|---|
| More agent traffic | `server` instances behind a load balancer with sticky routing on `Mcp-Session-Id` ([ADR-0011](./adr/0011-stateful-mcp-sessions.md)); if needed, dedicated gateway-only instances (`AG_MODULES=gateway`). The policy check runs in memory with no DB round-trip | Redis-backed rate limits, read replica |
| More console users | Stateless API, keyset pagination, indexed queries | Materialized views for dashboards |
| Audit volume | Append-only table + targeted indexes | Monthly partitions, retention job |
| Slow upstream servers | Per-upstream timeouts, connection reuse, bounded concurrency | Circuit breakers, per-upstream queues |
| Team growth | Module ownership via `CODEOWNERS`, `nx affected` CI | Extract a module into its own service |

---

## 9. Cross-cutting concerns

- **Config:** each app validates `process.env` against a Zod schema at startup and fails fast with a readable error.
- **Errors:**
  - domain errors are typed classes with a stable `code`, defined in `shared/contracts`;
  - one Nest exception filter maps them to HTTP problem details;
  - one mapper turns them into MCP tool errors with a clear denial message for the agent;
  - nothing else formats errors.
- **Logging:** pino as structured JSON, with a `correlationId` on every request/tool call and secrets redacted by path.
- **Security:**
  - passwords hashed with argon2id;
  - agent tokens are random 32-byte values, shown once and stored as SHA-256;
  - upstream credentials encrypted with AES-256-GCM under a master key from the environment;
  - parameterized SQL only;
  - Helmet, CORS allow-list and request size limits.
- **Observability:** `/healthz`, `/readyz` per app. Prometheus metrics come later.
