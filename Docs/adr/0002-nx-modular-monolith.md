# ADR-0002: Nx monorepo, modular monolith

- **Status:** Accepted
- **Date:** 2026-12-22

## Context

AgentGate has an Angular console, two NestJS backends and shared contracts. We want parallel work by several people, shared types end to end, and the option to scale parts independently. Starting with microservices would add network, deployment and consistency costs we don't need for the core scope.

## Decision

- Use **one Nx workspace (pnpm)** containing all apps and libraries.
- Business capabilities are **libraries** (`libs/server/<module>`, `libs/web/<domain>`) with explicit public APIs. Apps are thin composition roots.
- Boundaries are enforced with Nx tags + `@nx/enforce-module-boundaries`.

## Consequences

- One PR can change a contract and both its producer and consumer atomically.
- `nx affected` keeps CI fast as the codebase grows. The project graph shows coupling.
- Any module can later become its own service because it already talks only through its public API.
- Discipline is required, and lint rules provide it. Nx upgrades must be planned with `nx migrate`.
