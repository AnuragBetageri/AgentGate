# ADR-0003: Separate `api` and `gateway` apps sharing libraries

- **Status:** Superseded by [ADR-0010](./0010-single-server-app.md)
- **Date:** 2026-12-22

## Context

Agent traffic (MCP tool calls) is latency-sensitive and high-volume. Console traffic (REST) is bursty and lower-volume. Both use the same domain logic (identity, access, registry, approvals, audit).

## Decision

- Build two NestJS apps: **`gateway`** (data plane, `/mcp`) and **`api`** (control plane, `/api/v1`).
- Both import the same domain modules.
- Each domain module exposes a `*CoreModule` (providers, used by both apps) and a `*HttpModule` (controllers, used by `api` only).

## Consequences

- Each app scales and deploys independently, and console load can't slow agent calls.
- The gateway keeps enforcing cached permissions if the `api` is down.
- Two processes to run locally (`nx run-many -t serve`) and two Docker images.
- Shared code must stay framework-light so it works in both apps.
