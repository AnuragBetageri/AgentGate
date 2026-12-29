# AgentGate: Build Plan

The living plan. **Keep this file current:** update the status and the change log whenever scope, order or a decision changes, and mirror real design changes into [App-Design.md](./App-Design.md), [Architecture.md](./Architecture.md) or a new [ADR](./adr/README.md).

**Priority rule:** core features first (the eight core features in `AgentGate-Project-Document.docx`, maintained separately). UI/UX polish and Complexity 1–3 features come after, unless they come naturally with a core slice.

**Way of working:**
- Each phase is a set of **vertical slices** (contract → domain → use case → adapter → endpoint → screen), each built test-first.
- A phase is finished only when its exit criteria pass as automated tests.

Status legend: ⬜ not started · 🟨 in progress · ✅ done

---

## Phase 0: Foundations ✅

Goal: an empty but production-shaped workspace where writing the first test is frictionless.

- Nx + pnpm workspace, TypeScript strict, ESLint (module boundaries + layer rules), Prettier, Husky, commitlint.
- Apps scaffolded: `server` (one NestJS backend, see ADR-0010), `web` (empty shell), `demo-mcp-postgres`.
- Libraries: `shared/contracts`, `shared/util` (Clock, IdGenerator), `server/platform` (Zod env config, pino logging, error filter, health), `server/db` (Drizzle client, migration runner), `server/testing` (Testcontainers helper; domain builders are added with their models), `web/ui` (theme + tokens only).
- `docker-compose.yml`: Postgres 17 + demo MCP server.
- GitHub Actions CI using `nx affected` (lint, typecheck, test, int-test, build).
- `CODEOWNERS`, PR template with the Definition of Done.

**Completed (2026-12-22):** The workspace, apps/libraries, health endpoint, baseline migration, demo MCP server, shared UI tokens, hooks and CI are in place. The backend is one `server` app (ADR-0010) whose wiring is covered by a test that boots `AppModule` and calls `/healthz`. Docker runs through Colima (headless, no Docker Desktop). The Testcontainers test passes against real PostgreSQL 17, and `docker compose up` starts Postgres plus the demo MCP server, which a real MCP SDK client can initialize, list tools from and call. Running everything for real found four defects, each now covered by a test or fixed at its source:
- The migration test read the wrong table: Drizzle keeps its journal in `drizzle.__drizzle_migrations`.
- Testcontainers does not read Docker contexts, so it could not find Colima's socket. `configureContainerRuntime` (in `server/testing`) now handles Colima, OrbStack and Rancher Desktop.
- The demo MCP server reused one stateless transport, which the SDK allows to handle exactly one request, so every real session failed with an empty HTTP 500. It now builds a server and transport per request (`mcp-http-server.spec.ts` drives it with the real SDK client).
- The e2e spec was still the generator's template (expected a "Welcome" heading). It now checks the AgentGate shell.

Known gaps: e2e is verified on Chromium and WebKit only, because Firefox will not start on the dev machine (the bare browser binary fails with "Could not find profile folder"). CI does not run e2e yet; the Playwright journeys arrive with the console (Phase 5).

**Exit criteria (all verified):**
- ✅ `pnpm nx run-many -t lint test build` passes (also `typecheck`; all 10 projects, uncached).
- ✅ An integration test connects to a Testcontainers Postgres and runs migrations (`pnpm nx int-test db`, no Docker environment variables needed).
- ✅ `/healthz` responds on `server`, and on the demo MCP server in compose.

## Phase 1: Walking skeleton ✅

Goal: prove the riskiest path end to end before going deep anywhere.

- A configured seeded agent token → `POST /mcp` on `server` (MCP SDK, stateless Streamable HTTP) → the `pgdemo` upstream (`demo-mcp-postgres` via stdio) → result returned.
- The pipeline authenticates with a constant-time token comparison, resolves the `<prefix>__<tool>` name, allows the resolved tool for now, forwards the call, and audits the result.
- Audit events persist the agent, upstream, tool, decision, outcome and timestamp; tool arguments and results are deliberately not stored.
- Stateless means **a new MCP server and transport per HTTP request**: the SDK allows a stateless transport to handle exactly one request.

**Completed (2026-12-22):** The end-to-end test uses the real MCP SDK client, Testcontainers PostgreSQL and the real demo MCP server over stdio. It verifies authenticated `tools/list`, a forwarded `tools/call`, the result and its persisted audit row. Unit tests cover token parsing, name resolution, upstream failures, MCP error results and parameterized audit inserts.

**Exit criteria (verified):**
- ✅ A real MCP client lists the prefixed upstream tools through `/mcp`.
- ✅ A real tool call is forwarded to the stdio upstream and returns its result.
- ✅ The authenticated tool-call outcome is persisted in PostgreSQL.
- ✅ Invalid credentials are rejected; stateless `GET` and `DELETE` return 405.

## Phase 2: Identity ✅ (core feature 1)

- Users (created by an admin, no sign-up), argon2id passwords, forced temporary-password change on first login.
- Console login → JWT (1 h), logout; guards by console level (Admin / Approver / Member).
- Agent tokens: create (name + expiry, shown once, stored as SHA-256), list, revoke. The gateway authenticates with them (valid, not expired, not revoked, user active).

**Exit criteria (verified):** ✅ password/token/JWT unit tests. ✅ PostgreSQL repository integration tests, including one-time admin bootstrap and admin deactivation safeguards. ✅ API integration tests for login, forced first-login password change, role guards, logout, and personal token create/list/revoke. ✅ The gateway rejects expired, revoked, and inactive-user tokens.

## Phase 3: Access & policy engine ✅ (core features 2 + 5)

- Roles with parent (inheritance resolved with a recursive CTE), with circular inheritance rejected. The six default roles are seeded.
- Permissions: server + tool (or all tools of a server), effect `ALLOW | DENY | APPROVAL_REQUIRED`, optional **argument rules** (e.g. SQL statement type, `base == main`), approver role.
- `policy-engine` (pure): effective roles + tool + args → decision + reason. Default deny, deny wins.
- Gateway: `tools/list` filtered by role, `tools/call` authorized, permission cache refreshed by `LISTEN/NOTIFY`.

**Completed (2026-12-22):** The six roles and the project-document access matrix are seeded in PostgreSQL. Role ancestry is resolved with a cycle-safe recursive CTE; a database trigger rejects circular role changes. The pure policy engine handles wildcard tool names, argument equality, SQL statement rules, default deny, inherited-role specificity, and deny/approval precedence. Admin REST endpoints list roles and permissions, manage permissions, and grant/revoke permanent or expiring user roles. The gateway filters `tools/list` and authorizes every call; policy snapshots are invalidated with `LISTEN/NOTIFY` and have a one-second TTL fallback. Calls requiring approval are blocked with the required approver identified until the Phase 5 workflow is available.

**Exit criteria (all verified):**
- ✅ The role matrix is covered by table-driven policy tests.
- ✅ Inheritance and cycle rejection are covered by PostgreSQL integration tests.
- ✅ An intern's disallowed write through the gateway returns a clear denial and is audited.

## Phase 4: MCP server registry ✅ (core features 3 + 4)

- Register HTTP and stdio servers (name, prefix, environment), with credentials encrypted with AES-256-GCM.
- Tool discovery; new tools start **disabled**; the admin sets the risk level (LOW/MEDIUM/HIGH/CRITICAL) and enables them.
- The gateway aggregates tools from all enabled servers as `<prefix>__<tool>` and forwards with gateway-held credentials. Agents never see credentials.

**Completed (2026-12-23):** Added admin-only APIs to register HTTP/stdio servers, replace write-only credentials, discover tools, and assign risk levels and enablement. Credentials are stored with AES-256-GCM under `AG_CREDENTIAL_ENCRYPTION_KEY`; HTTP headers and stdio environment values are sent only by the gateway. Newly discovered tools remain disabled and unrated; a changed or removed definition is disabled pending review. The gateway aggregates enabled, discovered tools from the registry, applies role policy, and routes calls to the selected upstream. Production HTTP servers require HTTPS.

**Exit criteria (all verified):**
- ✅ PostgreSQL integration test covers registration data, encrypted-at-rest credentials, tool discovery records, default-disabled tools, and disabling changed/removed definitions.
- ✅ Credential crypto round-trip and authentication-tag/ciphertext tamper rejection have unit coverage.
- ✅ Authenticated API + MCP integration covers HTTP and stdio upstreams, discovery, enablement, policy-filtered visibility, forwarding, and credentials not appearing in API responses.
- ✅ Two HTTP MCP upstreams with overlapping tool names are aggregated under distinct prefixes.

## Phase 5: Approval workflow ✅ (core feature 6)

- `APPROVAL_REQUIRED` → create a `PENDING` request (args hash, required approver role) and tell the agent its number.
- Approvers with the required role approve or deny with a comment. **No self-approval** (domain rule + DB `CHECK`). Decided atomically: first decision wins.
- Retry with the same tool and the same args runs **once** and the request is marked `USED`. Undecided requests expire after 30 minutes.

**Completed (2026-12-23):** Added persistent, numbered approval requests bound to the requester, qualified tool, approver role, and a SHA-256 hash of canonicalized arguments; raw arguments are not stored. Eligible approvers can list their pending requests and approve or deny them with a required comment. Self-approval is rejected in the domain and by a database constraint. Decisions lock the request and atomically transition only pending requests, so the first decision wins. The gateway reports pending request numbers, permits one identical retry after approval, marks it `USED` before forwarding, and rejects replays. Pending requests expire after 30 minutes.

**Exit criteria (all verified):**
- ✅ Domain tests cover approval, denial, self-approval, repeated decisions, expiration, exact-match use, and replay rejection.
- ✅ PostgreSQL integration tests verify persistence, role authorization, the no-self-approval constraint, single-use retries, and concurrent decisions where exactly one wins.
- ✅ MCP/API integration covers pending request creation, the approver inbox, approve-with-comment, identical retry, and rejection of a repeated call.

## Phase 6: Audit logs & dashboard API ✅ (core features 7 + 8)

- Every outcome is audited (ALLOW, DENY, APPROVAL_REQUIRED, upstream error) with user, token, tool, decision, reason and latency. Append-only.
- Search and filter (user, tool, decision, date range) with keyset pagination.
- Dashboard stats: calls today, denials today, pending approvals, active users, top tools, recent activity.

**Completed (2026-12-23):** Audit events now record the user and token, qualified tool, decision, outcome, reason, latency, and timestamp without storing tool arguments or results. PostgreSQL rejects row updates, deletes, and truncates to keep the event log append-only. Admin-only `GET /api/v1/audit` supports user, tool, decision, and date filters with descending keyset pagination; `GET /api/v1/dashboard` returns calls and denials today, pending approvals, active users, top tools, and recent activity.

**Exit criteria (all verified):**
- ✅ PostgreSQL integration tests verify audit rows reject update and delete operations.
- ✅ Search filters and keyset pagination are covered by repository and API integration tests.
- ✅ Dashboard aggregates and recent activity are tested against seeded data.

## Phase 7: Console screens ✅

Built with semantic native controls and the shared `web/ui` design tokens. Keep it simple and clean; visual polish waits until after core.

1. Login + change password → 2. My Access (allowed tools, tokens, connect snippet for VS Code/Cursor/Claude) → 3. Approvals inbox → 4. Servers & tools → 5. Roles & permissions → 6. Users → 7. Audit explorer → 8. Dashboard.

**Completed (2026-12-23):** Added tab-scoped console authentication, password-change flow, role-aware routing and navigation, and all eight screens. Users can inspect effective MCP roles and policies, create/revoke personal tokens, and copy client settings. Approvers can decide with a required comment. Admins can register MCP servers, replace encrypted credentials, discover and rate tools, manage role grants and policies, create/deactivate users, search audit events, and view dashboard metrics. Local Angular development proxies `/api/v1` to the server.

**Exit criteria (all verified):**
- ✅ Component tests cover each screen; Auth tests cover session storage, bearer headers, and expired sessions.
- ✅ Playwright covers unauthenticated routing, sign-in for admin/member/approver roles, token creation, approval decisions, and server registration in Chromium and WebKit.
- ✅ API and PostgreSQL integration tests cover effective access and user-role grant listing.

## Phase 8: Hardening & demo ✅

**Completed (2026-12-23):** Added Helmet response headers with HSTS enabled only in production,
covered the headers with a server integration test, and made standard `NODE_ENV=production`
respected alongside `AG_NODE_ENV`. Reviewed and documented access control, cryptography, input
validation, logging, upstream trust boundaries, and the remaining ingress rate-limiting requirement.
Audited console empty/error states and fixed audit-search failures appearing as successful empty
results. Added a password-required, production-disabled, idempotent demo seed for the admin,
approver, and member roles, with PostgreSQL integration coverage. Added the local demo runbook and
rehearsed the core console flows in Chromium and WebKit.

**Exit criteria (verified):**
- ✅ Security headers and demo seeding are covered by server/PostgreSQL integration tests.
- ✅ Demo seed refuses production, uses no default passwords, preserves existing passwords, and
  assigns the expected demo roles.
- ✅ Audit error and empty states are distinct and covered by focused component tests.
- ✅ Local demo setup, approval flow, and known deployment security requirements are documented in
  the README.
- ✅ Server, web, and integration checks pass; Chromium and WebKit console flows pass.

---

## After core (backlog, in order)

- **Complexity 1:** DLP masking, temporary access requests, team scoping, rate limiting, advanced conditions + policy simulator, tool definition pinning, real-time updates (SSE), notifications (Slack/Email), plus UI/UX polish.
- **Complexity 2:** SSO (Keycloak/OIDC), OAuth for agents, group → role sync, hash-chained audit, partitioning + retention, multi-tenancy (RLS), analytics/compliance reports, CLI bridge, access matrix, service split.
- **Complexity 3:** AI policy builder, AI audit summaries, plain-English denials, AI risk scoring, anomaly detection, taint tracking.

---

## Change log

| Date | Change |
|---|---|
| 2026-12-22 | Initial engineering plan: Nx modular monolith, separate `api` and `gateway` apps, hexagonal modules, Drizzle + SQL migrations, Vitest + Testcontainers + Playwright, centralized `web/ui` design system, core-first phases. See ADR-0001 to ADR-0009. |
| 2026-12-22 | `AGENTS.md` (AI agent guide) added to `.gitignore`, like `Docs/`, until the plan is finalized. Remove both lines from `.gitignore` to share them. |
| 2026-12-22 | Phase 0 scaffold implemented. Testcontainers/Postgres verification remains pending until Docker is available. Workspace package aliases use valid scoped npm names such as `@agentgate/server-platform`. |
| 2026-12-22 | Backend merged into one `server` app with feature modules ([ADR-0010](./adr/0010-single-server-app.md), supersedes ADR-0003). `apps/api` and `apps/gateway` replaced by `apps/server`; the console stays a separate static `web` app. Gateway-only instances (`AG_MODULES`) are the documented scaling path, not built yet. |
| 2026-12-22 | **Phase 0 complete.** Docker installed (Colima). The Testcontainers migration test, the compose stack (checked with a real MCP SDK client) and e2e (Chromium, WebKit) are verified. Fixed along the way: the migration-journal assertion, Colima socket detection for Testcontainers, the demo MCP server's transport reuse (now one server and transport per request) and the stale e2e spec. Firefox e2e could not be verified on the dev machine. |
| 2026-12-22 | **Phase 1 complete.** Added the `mcp-proxy` and `audit` modules, timing-safe seeded bearer-token auth, stdio MCP forwarding with tool prefixes, persisted audit events and a real-client/Testcontainers integration test. Added the explicit `nx run db:migrate` command; migrations are not run automatically during server startup. |
| 2026-12-22 | **Phase 3 complete.** Seeded the six roles and access matrix; added recursive role evaluation, cycle protection, the pure policy engine, admin role/permission endpoints, LISTEN/NOTIFY policy-cache invalidation, and gateway tool filtering/enforcement. Added table-driven role tests and PostgreSQL/MCP integration coverage. |
| 2026-12-23 | **Phase 4 complete.** Added the MCP server/tool registry, AES-256-GCM credentials, admin management/discovery APIs, HTTP and stdio connectors, and registry-backed gateway aggregation. Verified with crypto, PostgreSQL, admin API, and multi-upstream MCP integration tests. |
| 2026-12-23 | **Phase 5 complete.** Added role-qualified approval requests, an approver inbox and decision API, atomic first-wins decisions, self-approval safeguards, canonical argument hashes, 30-minute pending expiry, and one-time gateway retries. Verified with domain, PostgreSQL concurrency, and MCP/API integration tests. |
| 2026-12-23 | **Phase 6 complete.** Added audit attribution, reasons and latency; append-only database protection; admin audit search with filters and keyset pagination; and dashboard aggregates. Verified with unit, PostgreSQL and server integration tests. |
| 2026-12-23 | **Phase 7 complete.** Added the authenticated console, all eight core screens, role-aware routing, personal token and approval workflows, administrative registry/access/user screens, and audit/dashboard views. Verified with component, Auth, API/PostgreSQL and Chromium/WebKit tests. |
| 2026-12-23 | **Phase 8 complete.** Added Helmet response headers, production-aware HSTS, an idempotent PostgreSQL-backed demo seed, distinct audit empty/error handling, an OWASP-oriented security review, and a local demo runbook. Verified with 28 Nx checks and Chromium/WebKit rehearsal. |
| 2026-12-29 | UI/UX polish: "Liquid Glass" console theme (glass tokens, one-click light/dark toggle that follows the OS by default, adaptive nav (inline → own row → menu with account and Sign out), compact policy lists (current and effective) with two-step bin removal, count badges and filters on long sections, tables that scroll inside their cards with sticky headers, spring motion, morphing nav lens, condensing top bar, route view transitions, skip link, glass switches and loading states) with reduced-motion/transparency/contrast fallbacks. See [App-Design.md §9.1](./App-Design.md). |
| 2026-12-29 | Gateway MCP sessions are now stateful: sessions are bound to their agent token, closed on revocation, and receive `notifications/tools/list_changed` when PostgreSQL triggers report access or registry changes, so clients refresh tools without restarting. See [ADR-0011](./adr/0011-stateful-mcp-sessions.md). |
