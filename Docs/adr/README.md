# Architecture Decision Records

Short records of significant decisions: context, decision and consequences. To change a decision, add a new ADR that **supersedes** the old one, and mark the old one as superseded. Don't rewrite history.

Template: copy [0000-template.md](./0000-template.md) and use the next number.

| # | Decision | Status |
|---|---|---|
| [0001](./0001-record-architecture-decisions.md) | Record architecture decisions | Accepted |
| [0002](./0002-nx-modular-monolith.md) | Nx monorepo, modular monolith | Accepted |
| [0003](./0003-separate-api-and-gateway-apps.md) | Separate `api` and `gateway` apps sharing libraries | Superseded by 0010 |
| [0004](./0004-hexagonal-modules.md) | Hexagonal (ports & adapters) backend modules | Accepted |
| [0005](./0005-drizzle-and-sql-migrations.md) | Drizzle ORM + hand-written SQL migrations | Accepted |
| [0006](./0006-tdd-and-testing-pyramid.md) | TDD with Vitest, Testcontainers and Playwright | Accepted |
| [0007](./0007-centralized-design-system.md) | Centralized `web/ui` design system | Accepted |
| [0008](./0008-core-identity-and-infrastructure.md) | Core uses JWT + agent tokens, no Keycloak/Redis | Accepted, transport amended by 0011 |
| [0009](./0009-approvals-by-retry.md) | Approvals complete by retry and are used once | Accepted |
| [0010](./0010-single-server-app.md) | One `server` app with feature modules | Accepted |
| [0011](./0011-stateful-mcp-sessions.md) | Stateful MCP sessions with tool-list change notifications | Accepted |
