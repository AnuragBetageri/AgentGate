# ADR-0008: Core uses JWT + agent tokens, no Keycloak/Redis

- **Status:** Accepted
- **Date:** 2026-12-22

## Context

[App-Design.md](../App-Design.md) describes the full target design (Keycloak SSO, OAuth for agents, Redis, BullMQ worker, Slack). The agreed **core scope** in the project document uses console login with JWT and personal agent access tokens.

## Decision

For core:
- **Console:** email + password (argon2id), JWT access token (1 h).
- **Agents:** opaque bearer agent tokens (stored as SHA-256 hashes).
- **No Redis or worker.** Caches are in memory in each process, refreshed by Postgres `LISTEN/NOTIFY`. Approval expiry is evaluated at read/decide time.
- **MCP transport:** Streamable HTTP in **stateless** mode, so gateway instances need no sticky sessions. _Amended by [ADR-0011](./0011-stateful-mcp-sessions.md): the gateway is now stateful._

Identity, cache, notification and job concerns sit behind ports so Keycloak, Redis and a worker can be added in Complexity 1–2 as new adapters.

## Consequences

- Fewer moving parts to build, run and test for the core demo.
- `tools/list_changed` push notifications are not available in stateless mode. Agents see permission changes on their next `tools/list`. Resolved by [ADR-0011](./0011-stateful-mcp-sessions.md).
