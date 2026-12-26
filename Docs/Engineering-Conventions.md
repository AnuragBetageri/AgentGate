# AgentGate: Engineering Conventions

Rules every contributor (human or AI agent) follows. If a rule is in the way, change it here in a pull request, and add an ADR if it is a real decision. Don't silently ignore it.

Related: [Architecture.md](./Architecture.md) · [Build-Plan.md](./Build-Plan.md) · [adr/](./adr/README.md)

---

## 1. Tooling baseline

| Concern | Choice |
|---|---|
| Runtime | Node.js 24 LTS (pinned in `.nvmrc` and `engines`) |
| Package manager | pnpm (workspace), lockfile committed |
| Monorepo | Nx: generators for every new app/lib, `nx affected` in CI |
| Language | TypeScript `strict: true`, plus `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride` |
| Lint / format | ESLint (flat config) + `@nx/enforce-module-boundaries` + Prettier |
| Git hooks | Husky + lint-staged (format + lint staged files), commitlint |
| Unit/integration tests | Vitest everywhere (Angular compiler and Vite TypeScript transform) |
| DB tests | Testcontainers (`postgres:17`) |
| E2E | Playwright |
| Local env | `docker compose up` (Postgres + demo MCP servers) on any Docker-compatible runtime (Docker Desktop, Colima, OrbStack), `pnpm nx serve server` and `pnpm nx serve web` |

---

## 2. Module boundaries (Nx tags)

Every project has one `scope:*` and one `type:*` tag in `project.json`.

| Tag | May depend on |
|---|---|
| `scope:shared` | `scope:shared` |
| `scope:server` | `scope:server`, `scope:shared` |
| `scope:web` | `scope:web`, `scope:shared` |
| `type:app` | anything in its scope |
| `type:feature` | `data-access`, `ui`, `core`, `util`, `contracts` (never another `feature`) |
| `type:data-access` | `contracts`, `util`, `core` |
| `type:ui` | `ui`, `util` |
| `type:domain-module` (server modules) | other modules' **public API**, `infra`, `contracts`, `util` |
| `type:domain-pure` (`policy-engine`) | `util`, `contracts` only |
| `type:infra` (`db`, `crypto`, `platform`) | `util`, `contracts` |
| `type:testing` | anything; only importable from `*.spec.ts` / `*.int-spec.ts` |

Layer rules **inside** a server module are listed in [Architecture.md §4](./Architecture.md#4-backend-module-anatomy-hexagonal).

**Import only via a library's public API** (`@agentgate/server-approvals`). Scoped npm names contain one package segment; deep imports (`…/src/infrastructure/…`) are lint errors.

---

## 3. Naming

| Thing | Convention | Example |
|---|---|---|
| Files | kebab-case + role suffix | `decide-approval.use-case.ts`, `approval.repository.ts`, `drizzle-approval.repository.ts` |
| Classes | PascalCase, role suffix | `DecideApprovalUseCase`, `ApprovalRepository` (port), `DrizzleApprovalRepository` (adapter), `InMemoryApprovalRepository` (fake) |
| Ports | `abstract class` (doubles as the Nest DI token) | `export abstract class AuditWriter { abstract write(e: AuditEvent): Promise<void> }` |
| Angular components | `ag-` prefix in `web/ui`, `app-` elsewhere | `ag-decision-badge`, `app-approvals-inbox-page` |
| Angular signals | noun; derived with `computed` | `pending = computed(...)` |
| Zod schemas / types | `XxxSchema` + `type Xxx = z.infer<…>` | `CreateTokenRequestSchema`, `CreateTokenRequest` |
| DB tables / columns | snake_case, plural tables | `agent_tokens.token_hash` |
| Env vars | `AG_` prefix, SCREAMING_SNAKE | `AG_DATABASE_URL`, `AG_MASTER_KEY` |
| Tool names exposed to agents | `<serverPrefix>__<tool>` | `pgprod__query` |
| Error codes | `MODULE_REASON` | `APPROVAL_SELF_APPROVAL_FORBIDDEN` |

---

## 4. Writing code

- **Use cases:**
  - one class, one public method `execute(input)`;
  - inputs and outputs are plain objects typed from `shared/contracts` or the domain;
  - no Nest decorators except `@Injectable()`.
- **Domain:**
  - immutable value objects;
  - invariants checked in factories (`Approval.create(...)`), not scattered across services;
  - no `null` in the domain: use `undefined` or explicit types.
- **Time and randomness are dependencies:** inject `Clock` and `IdGenerator`, never call `new Date()` or `crypto.randomUUID()` in domain or application code. This keeps expiry rules testable.
- **Errors:** throw a typed `DomainError` subclass with a stable `code`. Never throw strings. Never catch and swallow. Map errors to HTTP or MCP responses only at the edge.
- **Validation:** validate external input once at the edge with Zod (`nestjs-zod` pipes, MCP argument parsing). Code inside trusts its types.
- **No `any`.** Use `unknown` plus narrowing. `// eslint-disable` needs a comment saying why.
- **Small functions, early returns, no boolean flag parameters** (split the function instead).
- **Comments** explain *why*, not *what*.
- **Dependencies:**
  - add a dependency only when it removes real work;
  - pin exact versions for security-sensitive libraries (MCP SDK, crypto, auth);
  - record notable additions in the PR description.

### Angular

- Standalone + `ChangeDetectionStrategy.OnPush`, `input()`/`output()`/`model()` signal APIs, `inject()` instead of constructor injection.
- Presentational components have no injected services. Pages talk to stores, and stores talk to API clients.
- Templates use `@if` / `@for` (with `track`) and `@defer` for heavy widgets.
- **Styling:** use design tokens (`var(--ag-space-3)`, `var(--ag-color-primary)`) only. No hard-coded colours or pixel spacing in feature code. No `::ng-deep`.
- **Accessibility:**
  - every interactive element is keyboard reachable and labelled;
  - colour is never the only signal (badges use icon + text);
  - checked with Playwright + axe on key pages.

---

## 5. Testing (TDD)

Workflow for every behaviour: **red → green → refactor** (see the `test-driven-development` skill).

1. Write the smallest failing test that describes the behaviour in domain language.
2. Run it and see it fail for the expected reason.
3. Write the minimum code to pass.
4. Refactor with the tests green.

| Kind | File suffix | Scope | Runs in |
|---|---|---|---|
| Unit | `*.spec.ts` | domain, use cases (with fakes), pipeline steps, components, stores | every commit, < 10 s per lib |
| Integration | `*.int-spec.ts` | Drizzle adapters, migrations, SQL constraints, gateway ↔ demo MCP server via the real MCP SDK client | CI on affected libs |
| Port contract | `*.contract.ts` (shared suite) | the same suite runs against the fake **and** the Drizzle adapter | with integration tests |
| E2E | `apps/web-e2e/**/*.e2e.ts` | critical user journeys only | CI on `main` + pre-release |

**Rules:**
- **Fakes over mocks.** Use in-memory port implementations from `libs/server/testing`. Use `vi.fn()` only for verifying an interaction that *is* the behaviour, such as "audit was written once".
- **Test data builders** from `libs/server/testing`: `aUser().withRole('INTERN').build()`, `aTool('pgprod__query').risk('HIGH').build()`.
- **Policy matrix as executable spec.** The role table in the project document is a table-driven test (`it.each`) in `policy-engine`. Every cell is a test case.
- **Integration tests:**
  - one Postgres container per test run;
  - each test runs in a transaction that is rolled back, or on a freshly truncated schema;
  - migrations run exactly as in production.
- **Name tests by behaviour:** `it('denies an intern calling a write tool on GitHub')`, not `it('works')`.
- **Determinism:** no real time, network or random values in unit tests. Use `FixedClock`, `SequenceIdGenerator` and demo MCP servers.
- **Coverage gates** (CI): `policy-engine` ≥ 95% branches. Domain and application layers ≥ 85% lines. Coverage is a floor, not a goal.

---

## 6. Git workflow

- **Trunk-based:** short-lived branches from `main`, merged within days.
- Branch names: `feat/<module>-<short-desc>`, `fix/<module>-<short-desc>`, `chore/…`, `docs/…`.
- **Conventional Commits**, with the module as scope: `feat(approvals): consume approved request once`, `test(policy-engine): cover inherited deny`.
- Pull requests are small (aim for < 400 changed lines) and focused on one behaviour or slice.
- `CODEOWNERS` maps each `libs/server/<module>` and `libs/web/<domain>` to an owner, so multiple people can work in parallel with clear reviewers.

### CI pipeline (GitHub Actions)

1. `pnpm install --frozen-lockfile`
2. `nx format:check`
3. `nx affected -t lint typecheck test` (unit)
4. `nx affected -t int-test` (Testcontainers)
5. `nx affected -t build`
6. On `main`: `nx run web-e2e:e2e`

All required checks must pass before merging. No skipped or `.only` tests are allowed on `main` (lint rule).

---

## 7. Definition of Done

A slice is done when:

- [ ] Behaviour is covered by tests written first, all green locally and in CI.
- [ ] Lint, typecheck and module-boundary checks pass with no new warnings.
- [ ] Public API changes are reflected in `shared/contracts`, and the OpenAPI/MCP docs regenerate cleanly.
- [ ] Migrations are forward-only, reviewed and tested by an integration test.
- [ ] Security checklist: authz enforced on the server, input validated at the edge, no secrets logged.
- [ ] UI (if any) uses `web/ui` components and tokens only, is keyboard accessible, and handles loading, empty and error states.
- [ ] **Docs updated:** [Build-Plan.md](./Build-Plan.md) status and change log. If the plan or a design decision changed, update [App-Design.md](./App-Design.md), [Architecture.md](./Architecture.md) and/or add an ADR.

---

## 8. Clean Code Design Principles

These conventions adapt Robert C. Martin's *Clean Code* to AgentGate. The chapter references identify where each principle is discussed.

### Simple design

Apply Kent Beck's four rules in the order presented in the book:

1. **Keep the tests passing.** Cover the intended behaviour and keep the suite green while refactoring.
2. **Remove duplication.** Give each business rule one home so a change does not require updating copies. Do not combine code that happens to look alike but changes for different reasons.
3. **Make intent clear.** Use domain terms in names and structure code and tests so a reader can see what behaviour they express.
4. **Avoid unnecessary classes and methods.** Add a boundary or helper when it clarifies a responsibility or removes duplication, not just to add structure.

### Functions, objects and classes

- **One job and one level of abstraction per function.** Keep workflow steps separate from low-level details. Make side effects visible in the API and, where practical, separate operations that change state from queries that report it.
- **Encapsulate implementation details.** Expose what an object can do rather than how it stores its data. Use plain data objects for boundary contracts. Follow the **Law of Demeter**: ask a direct collaborator to do the work instead of reaching through its internals.
- **Single Responsibility Principle and cohesion.** Keep methods and state together when they serve the same purpose. Split a class or module when its responsibilities change for different reasons.
- **Open–Closed Principle.** At a proven extension point, add a new implementation without rewriting stable callers. For example, support a second approval store by adding a repository adapter rather than branching inside the use case.
- **Dependency Inversion Principle.** Application and domain logic depend on ports, not infrastructure details. Adapters implement the ports; use cases do not import concrete adapters.

### System design

- **Separate construction from use.** Wire concrete dependencies at the application boundary, such as in Nest modules, and inject them rather than constructing them inside use cases.
- **Keep cross-cutting concerns separate.** Put concerns such as request logging at the appropriate boundary rather than repeating them throughout domain logic.
- **Let the design evolve.** Add abstractions and infrastructure as requirements become concrete. Keep boundaries clear so local decisions can change without rewriting unrelated modules.
