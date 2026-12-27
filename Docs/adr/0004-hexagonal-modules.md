# ADR-0004: Hexagonal (ports & adapters) backend modules

- **Status:** Accepted
- **Date:** 2026-12-22

## Context

We want fast, isolated tests, SOLID design, and the freedom to swap infrastructure later (e.g. JWT → Keycloak, in-memory cache → Redis, stdio → HTTP upstreams) without touching business rules.

## Decision

- Every backend module has four layers: `domain` → `application` (use cases + ports) → `infrastructure` (adapters) → `interface` (Nest controllers and modules).
- Dependencies point inwards. Ports are `abstract class`es used as Nest DI tokens.
- Each port has a production adapter and an in-memory fake. Both pass a shared contract test suite.
- The policy engine is a separate **pure** library with no I/O.

## Consequences

- Domain and use-case tests run in milliseconds without Postgres or Nest.
- Infrastructure is replaceable by adding an adapter.
- There are more files than a "service + repository" layout. The generators and the consistent folder shape keep this manageable.
