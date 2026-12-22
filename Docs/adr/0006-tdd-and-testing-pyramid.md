# ADR-0006: TDD with Vitest, Testcontainers and Playwright

- **Status:** Accepted
- **Date:** 2026-12-22

## Context

AgentGate is a security product: a wrong policy decision is a security incident. The behaviour is also highly specifiable (role matrix, approval state machine).

## Decision

- **Test-driven development** for all behaviour: red → green → refactor.
- **Vitest** for unit tests in all projects (Angular's compiler and Vite's TypeScript transform for NestJS), giving one runner and one API.
- **Testcontainers** (`postgres:17`) for adapter, migration and concurrency tests.
- The **real MCP SDK client** against demo MCP servers for gateway integration tests.
- **Playwright** for a small set of critical E2E journeys.
- The project document's role matrix lives as a table-driven test in `policy-engine`.

## Consequences

- High confidence in decisions, and fearless refactoring.
- Integration tests need Docker locally and in CI.
- A slower start per feature, repaid by fewer regressions.
