# AgentGate User Manual

AgentGate sits between your AI agents (VS Code, Cursor, Claude Desktop and other MCP clients)
and the company's MCP tool servers. Every tool call is checked against your roles and policies,
may require a human approval, and is recorded in an audit log.

This manual explains how to use the AgentGate console. For installing and running the
application, see the [Developer Guide](./Developer-Guide.md).

## Contents

1. [Concepts](#1-concepts)
2. [Signing in](#2-signing-in)
3. [What you can see](#3-what-you-can-see)
4. [For every user: My access and agent tokens](#4-for-every-user-my-access-and-agent-tokens)
5. [For approvers: Approvals inbox](#5-for-approvers-approvals-inbox)
6. [For admins](#6-for-admins)
7. [End-to-end example](#7-end-to-end-example)
8. [Troubleshooting](#8-troubleshooting)

## 1. Concepts

| Term                  | Meaning                                                                                                                                                                                          |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Console role**      | What you can do in the web console: `member`, `approver` or `admin`.                                                                                                                             |
| **MCP role**          | What your agents can do with tools, for example `DEVELOPER` or `DBA`. Roles can inherit from a parent role.                                                                                      |
| **MCP server**        | An upstream tool server registered by an admin. Each has a **tool prefix**, e.g. `demo`.                                                                                                         |
| **Tool name**         | Tools are exposed as `<prefix>__<tool>`, e.g. `demo__list_tables`.                                                                                                                               |
| **Policy**            | A rule linking a role and a tool pattern to an effect: **Allow**, **Deny** or **Approval required**. Patterns can use `*`, e.g. `github__get*`.                                                  |
| **Argument rule**     | An optional extra condition on a policy, e.g. "only `SELECT` SQL statements".                                                                                                                    |
| **Agent token**       | A personal secret your MCP client uses to call AgentGate. Each token has a name and expiry date.                                                                                                 |
| **Approval request**  | Created when a policy requires approval. It has a number, is valid for 30 minutes, and can be used once.                                                                                         |
| **Audit event**       | An append-only record of a tool call: who, which tool, decision, outcome, reason and latency. Tool arguments and results are never stored.                                                       |

**How a decision is made.** Tools are denied unless a policy permits them. Policies on your
directly assigned roles take precedence over inherited ones. At the same level, **Deny** wins over
**Approval required**, which wins over **Allow**.

### Seeded roles

| Role             | Inherits from | Can approve | Notes                                     |
| ---------------- | ------------- | ----------- | ----------------------------------------- |
| `INTERN`         | —             | No          | Read-only style access                    |
| `DEVELOPER`      | `INTERN`      | No          |                                           |
| `LEAD_DEVELOPER` | `DEVELOPER`   | Yes         | Approves developer requests by default    |
| `ENG_MANAGER`    | —             | Yes         |                                           |
| `DBA`            | —             | Yes         |                                           |
| `SECURITY_ADMIN` | —             | Yes         | Admin role                                |

Your organisation may change these roles and their policies.

## 2. Signing in

1. Open the console (locally `http://localhost:4200`).
2. Enter your **Work email** and **Password**, then select **Sign in**.
3. **First sign-in:** an admin created your account with a temporary password. On the
   **Set a new password** screen, enter the temporary password, choose a new password, confirm it
   and select **Update password**. You cannot use the console until you do this.
4. To leave, select **Sign out** in the top-right corner.

Your session is kept only in the current browser tab and expires after one hour. Opening a new tab
or closing the tab requires you to sign in again.

## 3. What you can see

The top navigation depends on your console role:

| Page             | Member | Approver | Admin |
| ---------------- | :----: | :------: | :---: |
| Overview         |        |          |   ✓   |
| My access        |   ✓    |    ✓     |   ✓   |
| Approvals        |   ✓    |    ✓     |   ✓   |
| Servers & tools  |        |          |   ✓   |
| Roles & policies |        |          |   ✓   |
| Users            |        |          |   ✓   |
| Audit            |        |          |   ✓   |

The **Approvals** page only lists requests you are entitled to decide, based on your MCP roles.

## 4. For every user: My access and agent tokens

Open **My access**.

### Review your access

- **Effective roles** lists your roles. _Direct_ means assigned to you; a number shows how many
  levels it was inherited.
- **Effective tool policies** lists the tool patterns you can use and their effect. For
  _Approval required_, the approver role is shown next to the effect.

Argument rules can still block a specific call at run time (for example, a non-`SELECT` query).

### Create an agent token

1. Under **Agent tokens**, enter a **Token name** (e.g. `laptop-vscode`) and an **Expires** date.
2. Select **Create token**.
3. The secret is displayed **once**. Copy it, or use one of the ready-made snippets:
   - **Copy VS Code settings** — paste into your workspace or user `mcp.json`.
   - **Cursor** — paste into Cursor's MCP settings.
   - **Claude Desktop** — paste into `claude_desktop_config.json`.

Example (VS Code):

```json
{
  "servers": {
    "AgentGate": {
      "type": "http",
      "url": "https://agentgate.example.com/mcp",
      "headers": { "Authorization": "Bearer <your-token>" }
    }
  }
}
```

The snippets use the address of the console you are signed in to, followed by `/mcp` (locally
`http://localhost:4200/mcp`, which the development server forwards to the gateway).

**Keep tokens secret.** Do not commit them to source control or share them. If a token leaks or is
no longer needed, select **Revoke** next to it. Revoked tokens stop working immediately.

### Requesting temporary access

Open **Temporary access**, choose a role and a team (or Global), enter a reason and choose a
duration of 15–480 minutes. A designated team approver reviews team requests; a console admin
reviews global requests. The duration starts on approval, and pending requests expire after
24 hours. Team grants apply only to that team's registered connectors and require continued team
membership. Temporary access does not bypass tool-call approvals or other policy conditions.

### Using tools from your agent

After connecting, your agent only sees tools you are permitted to use. When it calls a tool:

- **Allowed** — the call runs normally.
- **Denied** — the agent receives an error with the reason.
- **Approval required** — the agent receives a message containing a request number. Ask an
  approver to review it. Once approved, **retry the identical call** (same tool and same
  arguments) within 30 minutes. An approval works only once.

## 5. For approvers: Approvals inbox

Open **Approvals**. Each card shows the request number, approver role, tool, requester and expiry
time.

1. Contact the requester to understand the request. Tool arguments are deliberately not stored or
   shown.
2. Enter a **Decision comment** (required).
3. Select **Approve** or **Deny**.

Select **Refresh inbox** to load new requests. When nothing is pending you will see
_"You're all caught up"_.

## 6. For admins

### Overview (dashboard)

Shows tool calls and denials today, pending approvals, active users, most-used tools and recent
activity. Select **Refresh** to update.

### Users

- **Create a user:** enter **Email**, a **Temporary password**, and a **Console role**
  (Member, Approver or Admin), then select **Create user**. Give the temporary password to the user
  through a secure channel; they must change it at first sign-in.
- **All users** shows each account's role, status and whether a password change is pending.
- Select **Deactivate** to block an account, or **Activate** to restore it. You cannot deactivate
  your own account.

Creating a user does not grant tool access. Assign MCP roles in **Roles & policies**.

### Servers & tools

1. **Register an MCP server**
   - **Name** — a display name.
   - **Tool prefix** — 2–32 lowercase characters starting with a letter (letters, digits, `_`,
     `-`), e.g. `demo`.
     Tools appear to agents as `<prefix>__<tool>`.
   - **Environment** — Development, Staging or Production.
   - **Transport**
     - _Streamable HTTP_ — enter the **Server URL**. Production servers must use HTTPS.
     - _stdio_ — enter the **Command** and **Arguments (JSON array)**, e.g. `["server.js"]`.
   - **Credentials (JSON object)** — optional. For HTTP, keys are header names
     (`{"Authorization": "Bearer …"}`); for stdio, keys are environment variable names. Never put
     secrets in command arguments.
   - Select **Register server**.
2. In **Registered servers**, select **Discover** to fetch the server's tools, then **View tools**.
3. In **Discovered tools**, new or changed tools are **disabled** and **Unrated**. For each tool you
   want to offer, choose a **Risk** level, tick **Enabled**, and select **Save**. Both are required.
4. To rotate secrets, select **Replace credentials**, enter the complete new JSON object, and select
   **Save credentials**. Existing credentials can never be viewed.

Only tools that are enabled **and** permitted by a policy are visible to agents.

### Roles & policies

- **Role catalog** shows each role, its parent, and whether it can approve or is an admin role.
- **Grant or revoke a role:** choose a **User**, a **Role**, and an optional **Expires** date, then
  select **Grant role**. The user's current grants appear below; select **Revoke** to remove one.
- **Create a policy:**
  1. Choose a **Role** and enter a **Tool pattern**, e.g. `demo__list_tables` or `github__get*`.
  2. Choose an **Effect**. For _Approval required_, also choose an **Approver role** (only roles
     that can approve are listed).
  3. Optionally add a **Reason** (shown in audit records and denial messages).
  4. Optionally add **Argument rules** as a JSON array, then select **Add policy**.
- **Current policies** lists all policies; select **Remove** to delete one.

Policy changes take effect immediately on the gateway.

Argument rule examples:

```json
[{ "argument": "base", "operator": "ARG_EQUALS", "value": "main" }]
```

```json
[{ "argument": "sql", "operator": "SQL_STATEMENT_IN", "value": ["SELECT"] }]
```

`ARG_EQUALS` matches an exact argument value. `SQL_STATEMENT_IN` allows only the listed SQL
statement types in the `sql` argument.

### Audit explorer

Filter by **User ID**, **Tool**, **Decision** (Allow, Deny, Approval required), and a **From**/**To**
time range, then select **Apply filters**. Results are newest first, 50 per page; select
**Next page** for more. Each row shows time, user, token, tool, decision, outcome, reason and
latency. Audit records cannot be edited or deleted.

## 7. End-to-end example

This walkthrough uses the local demo accounts (`admin@agentgate.test`, `approver@agentgate.test`,
`member@agentgate.test`) described in the [Developer Guide](./Developer-Guide.md#5-load-demo-data).

1. **Admin** signs in, changes the temporary password, and opens **Servers & tools**.
2. Registers a server named `Demo Postgres`, prefix `demo`, transport _Streamable HTTP_, URL
   `http://localhost:4000/mcp`.
3. Selects **Discover** → **View tools**, sets `list_tables` to risk _Low_, ticks **Enabled**, and
   saves. Leaves `query` disabled.
4. In **Roles & policies**, creates a policy: role `DEVELOPER`, pattern `demo__list_tables`,
   effect _Approval required_, approver role `LEAD_DEVELOPER`.
5. **Member** signs in, changes the password, creates a token in **My access**, and copies the
   VS Code settings into their MCP client.
6. The member asks the agent to list database tables. The agent reports that approval is required
   and gives a request number.
7. **Approver** signs in, opens **Approvals**, adds a comment and selects **Approve**.
8. The member retries the same request; the tool call now succeeds.
9. **Admin** reviews the calls in **Audit** and the totals on **Overview**.

## 8. Troubleshooting

| Problem                                                   | What to do                                                                                                          |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Sent back to the sign-in page                              | Your session expired (1 hour) or you opened a new tab. Sign in again.                                               |
| A page is missing from the navigation                      | It requires the admin console role. Ask an admin.                                                                   |
| My agent does not see a tool                               | The tool may be disabled, or no policy permits it for your roles. Check **My access** and ask an admin.             |
| "No permission allows …"                                   | No policy matches the tool for your roles.                                                                          |
| The call still says approval required after approval       | Retry with exactly the same arguments, within 30 minutes, using the same account. Each approval works once.         |
| Approve/Deny buttons are disabled                          | Enter a decision comment first.                                                                                     |
| Lost a token secret                                        | Secrets are shown once. Revoke the old token and create a new one.                                                  |
| Account is inactive                                        | Ask an admin to reactivate it.                                                                                      |
