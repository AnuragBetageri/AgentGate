# ADR-0010: One `server` app with feature modules

- **Status:** Accepted
- **Date:** 2026-12-22
- **Supersedes:** [ADR-0003](./0003-separate-api-and-gateway-apps.md)

## Context

ADR-0003 split the backend into two deployables, `api` and `gateway`. In practice AgentGate is built and run by a small team, the core scope describes "a single NestJS + Angular + PostgreSQL app", and two processes doubled the wiring, configuration, Docker images and local setup without any feature needing it yet. We still want modules with clear roles so several people can work in parallel, and a path to scale agent traffic separately if it ever outgrows the console.

## Decision

- Build **one NestJS backend app, `apps/server`**. It hosts:
  - the console REST API under `/api/v1` (control-plane modules),
  - the agent MCP endpoint `/mcp` (the `mcp-proxy` gateway module),
  - `/healthz` (platform).
- `apps/server` is a thin **composition root**: it only imports Nest modules from `libs/server/*`. All logic stays in feature libraries with enforced Nx boundaries ([ADR-0002](./0002-nx-modular-monolith.md), [ADR-0004](./0004-hexagonal-modules.md)).
- Each domain module keeps the `*CoreModule` (providers) / `*HttpModule` (console controllers) split. The gateway module imports only `*CoreModule`s, so console controllers never leak into the agent path.
- Each HTTP module declares its own route base (`api/v1/...` or `mcp`). No global prefix that would affect other modules.
- The Angular console (`apps/web`) stays a **separate static deployable** (nginx/CDN) that calls `/api/v1`. Static files scale and cache independently of Node.

## Consequences

- One process to run locally (`nx serve server`), one Docker image, one config schema, one health check.
- No duplicated module wiring or network hop between the console and the gateway.
- Console load and agent calls share a process. Mitigation: the server is stateless and scales horizontally behind a load balancer.
- **Scaling path when needed (not built now):** run the same image with a module selector (e.g. `AG_MODULES=gateway` or `AG_MODULES=console`) so busy agent traffic gets dedicated instances. This only changes which modules the composition root imports; no code is split. The per-deployment DB roles in [App-Design §7.5](../App-Design.md#75-least-privilege-database-roles) apply once that split exists.
- If the server is down, both the console and the agent path are down. Availability comes from running 2+ instances, not from separate services.
