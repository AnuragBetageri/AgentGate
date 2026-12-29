# ADR-0011: Stateful MCP sessions with tool-list change notifications

- **Status:** Accepted
- **Date:** 2026-12-29
- **Amends:** [ADR-0008](./0008-core-identity-and-infrastructure.md) (MCP transport)

## Context

The gateway used stateless Streamable HTTP (`POST` only). MCP clients cache `tools/list`, so a newly enabled tool or a new ALLOW policy only appeared after the user restarted their MCP connection. Removals and denials were always enforced immediately, because every call is re-checked, but the tool list was stale.

## Decision

- `/mcp` runs Streamable HTTP in **stateful** mode. `initialize` without `Mcp-Session-Id` creates a session; later `POST`, `GET` (SSE) and `DELETE` requests must carry it.
- A session is bound to the agent token that created it. Another token gets 404. Sessions close when their token is revoked or expires, or the user is deactivated, and after 30 minutes idle with no open stream. Limits: 16 sessions per token, 10 000 per instance (least recently used evicted).
- The gateway advertises `tools.listChanged`. Statement-level triggers on access, registry and token tables run `pg_notify('gateway_tools_changed')`. Each instance `LISTEN`s, debounces for 250 ms, recomputes each session's visible tools and sends `notifications/tools/list_changed` only when the list differs from what the session last listed.

## Consequences

- Clients that support `list_changed` (VS Code, for example) pick up added or removed tools without a restart. Clients without support still need a reconnect to see additions.
- Sessions live in memory per instance. Multiple instances need sticky routing on `Mcp-Session-Id`; otherwise a client gets 404 and must re-initialize, as the MCP specification requires.
- A notification sent while the client has no SSE stream open is dropped (no event store). Because the stored fingerprint only updates on `tools/list`, the next change event resends it.
