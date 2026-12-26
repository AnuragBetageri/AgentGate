# AgentGate: A Secure Gateway for Company AI Agents

## Problem Statement

Developers now use AI agents (GitHub Copilot, Claude, Cursor and in-house bots) that connect to company systems such as GitHub, databases, Jira and Slack through **MCP (Model Context Protocol) servers**.

Today each developer connects these agents directly, using their own stored credentials. As a result, companies have:

- **No visibility:** no record of which agent accessed what data or performed what action.
- **No control:** an agent can run destructive actions (for example `DELETE` on a production database, or merging to `main`) whenever its token allows it.
- **Credential sprawl:** API tokens and database passwords sit unencrypted in local config files on every laptop.
- **Data leakage:** sensitive data (customer personal data, secrets, Aadhaar/PAN numbers) in tool results is sent to external AI providers.
- **New attack types:** prompt injection through untrusted content, and tampered MCP tool definitions ("rug pulls").

Because of these risks, security teams either block AI agents entirely or allow them without oversight.

> **Problem statement:** Organizations lack a centralized way to control, secure and audit how AI agents access internal tools and data through MCP. This either blocks safe adoption of AI agents or exposes the company to data leaks, destructive actions and compliance violations.

## Proposed Solution

**AgentGate** is a central gateway between all AI agents and all MCP servers in a company. Agents connect to a single endpoint, and every tool call passes through it:

1. **Authenticate:** identify the user, the agent and the session.
2. **Authorize:** check role-based policies, for example "interns get read-only access" or "destructive SQL requires the DBA role".
3. **Approve:** hold risky actions until a human approves them through Slack or the dashboard.
4. **Protect:** mask secrets and personal data in results before the agent sees them.
5. **Audit:** log every call to a tamper-evident audit trail, shown on a live dashboard.

The gateway holds all upstream credentials, so agents never see raw tokens and cannot bypass the gateway.

## Role-Based Access Levels

What an agent may do depends on the **role of the user** it acts for. An agent never gets more access than its user has.

| Role | GitHub code | Merge to `main` | Staging DB | Production DB | Jira / Slack | Audit logs & policies |
|---|---|---|---|---|---|---|
| **Intern** | Read (own team) | ❌ No | Read | ❌ No | Read + comment | ❌ No |
| **Developer** | Read + write PRs | ⚠️ Needs approval | Read + write | ❌ No | Write | Own activity |
| **Lead Developer** | Write | ✅ Yes (approves others) | Write | Read (sensitive data masked) | Write | Team view |
| **Engineering Manager** | Read | ❌ No | Read | ❌ No | Full | Team view + approves requests |
| **DBA / SRE** | Read | ❌ No | Full | Write (`DROP`/`DELETE` need approval) | Write | Team view |
| **Security Admin** | Read | ❌ No | ❌ No | ❌ No | Read | Full (manages policies) |

**Access rules:**
- **Default deny:** any action not explicitly allowed for a role is blocked.
- **Role hierarchy:** a Lead Developer inherits Developer access, which inherits Intern access.
- **Team scoping:** users (and their agents) can only reach their own team's repositories and data.
- **Temporary access:** a user can request higher access for a limited time. For example, an intern gets production read access for 2 hours after a manager approves, and it then expires automatically.
- **No self-approval:** users can never approve their own requests (separation of duties).
- **Clear denials:** the agent is told why an action was blocked and how to request access, for example *"Blocked: interns have read-only access to GitHub. Request access: &lt;link&gt;"*.

**How access is stored in the database:**

```
roles             (id, name, parent_role_id)            -- hierarchy, resolved with a recursive query
permissions       (role_id, server, tool, access_level) -- none | read | write | approval | full
user_roles        (user_id, role_id, team_id, expires_at) -- team scope + temporary access
access_requests   (id, user_id, requested_role, reason, approver_id, status, expires_at)
```

Each tool call is checked by finding the user's active roles (ignoring expired grants), adding inherited roles, and selecting the highest access level for that tool. Every decision is written to the audit log.

## Easier Access Setup

Besides security, the gateway makes access simpler to manage, because access is set up **once, in one place**, instead of separately in every tool for every person.

| Task | Without AgentGate | With AgentGate |
|---|---|---|
| New developer joins | Separate tokens for GitHub, DB, Jira and Slack, plus config edits in every AI tool | Add to an SSO group and run `npx agentgate login` |
| Intern becomes developer | Update permissions in every tool, one by one | Change one role, and access to every tool updates |
| Temporary production access | An admin creates credentials and must remember to revoke them | Request in Slack, a manager approves, access expires automatically |
| Employee leaves | Find and revoke tokens in every system; leftover tokens still work | Disable the SSO account, and all agent access stops at once |
| "Who can access production?" | Check every system separately | One screen shows who can access what, and why |
| New tool added | Every developer configures it separately | The admin registers it once, and allowed roles get it |

**Trade-off:** an admin does a one-time setup (registering servers, reviewing role templates, connecting SSO), and the company hosts the gateway unless it uses the SaaS version.

```mermaid
flowchart LR
    A[VS Code Copilot] --> G
    B[Claude / Cursor] --> G
    C[Internal bots] --> G
    G[AgentGate<br/>Auth · Policy · Approval<br/>Masking · Audit] --> S1[GitHub MCP]
    G --> S2[Database MCP]
    G --> S3[Jira / Slack MCP]
    G <--> DB[(PostgreSQL)]
```

## Role of the Database (PostgreSQL)

The database is the core of the system:

| Area | Data stored | Database concepts used |
|---|---|---|
| Identity and access | Users, teams, roles, permissions | Role hierarchy (recursive queries), row-level security (multi-tenant) |
| Server and tool registry | MCP servers, tools, version history | JSONB, hashing for change detection |
| Policies | Rules, priorities, version history | JSONB conditions, versioning, triggers |
| Credentials | Encrypted tokens and secrets | Encryption at rest, key rotation |
| Audit log | Every tool call (high volume) | Range partitioning, indexing, hash-chained append-only rows |
| Approvals and alerts | Approval requests and anomaly alerts | Transactions, concurrency control |
| Dashboards | Usage and denial statistics | Materialized views, aggregations |

## Scope (First Version)

- A gateway that combines 2–3 MCP servers (GitHub, PostgreSQL, filesystem)
- Role-based access levels (Intern, Developer, Lead Developer, Manager, DBA/SRE, Security Admin)
- Approval workflow for risky actions
- Masking of secrets and personal data
- Audit logging with a web dashboard

## Target Users

- **Security and compliance teams:** visibility, control, audit reports
- **Engineering managers and platform teams:** a standard, safe agent setup
- **Developers:** one-command setup, with no tokens to manage

## Tech Stack

PostgreSQL · TypeScript (Node.js) with the official MCP SDK · Redis · Next.js dashboard · Docker

## Expected Outcome

Companies can **adopt AI agents safely**, because every agent action is authorized, protected and auditable.
