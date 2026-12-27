# ADR-0009: Approvals complete by retry and are used once

- **Status:** Accepted
- **Date:** 2026-12-22

## Context

[App-Design.md §5.7](../App-Design.md) describes holding the agent's call open for up to 60 s while waiting for a decision. The project document's core approval flow instead returns immediately with a request number. The user retries after approval, and the approved request runs once.

## Decision

Follow the project document for core:
1. On `APPROVAL_REQUIRED`, create a `PENDING` request (user, tool, args hash, required approver role, expiry = now + 30 min) and return its number to the agent.
2. An approver with the required role (never the requester) approves or denies it with a comment, atomically: the first decision wins.
3. A retry with the same user, tool and args hash atomically moves `APPROVED` → `USED` and runs exactly once.
4. Requests not decided within 30 minutes are treated as `EXPIRED`.

Holding the call open with progress notifications may be added later (Complexity 1, real-time updates) on top of this model.

## Consequences

- Stateless, easy to test and safe under concurrency (the rules live in conditional SQL updates).
- Slightly less smooth for the user (a manual retry), mitigated by a clear message to the agent.
