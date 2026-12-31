# AgentGate — End-User Demo Flow

A step-by-step live showcase of AgentGate's implemented features across **three user personas** (**Admin**, **Member**, and **Approver**), demonstrating real-time policy enforcement, human-in-the-loop approvals, and append-only auditing.

---

## 1. Prerequisites & Environment Setup

Before starting the demo, ensure all four local services are running:

```sh
# 1. Start PostgreSQL (5432) and Demo Postgres MCP server (4000)
docker compose up -d

# 2. Run migrations and seed the three demo accounts (requires AG_DEMO_*_PASSWORD in .env)
pnpm nx run db:migrate
pnpm nx run server:seed-demo

# 3. Start the AgentGate backend (http://localhost:3000) and web console (http://localhost:4200)
pnpm nx serve server
pnpm nx serve web
```

### Demo Personas (Separate Browser Windows / Contexts)

Because AgentGate stores console sessions in tab-scoped `sessionStorage`, open **three separate browser windows or tabs** (automated automatically via isolated Playwright contexts):

| Window | Persona | Account | Console Role | MCP Role | Purpose in Demo |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Window 1** | **Admin** | `admin@agentgate.test` | `admin` | *(Console Admin)* | Register MCP server, enable tools, configure policies, view Audit & Overview |
| **Window 2** | **Member** | `member@agentgate.test` | `member` | `DEVELOPER` (inherits `INTERN`) | Inspect effective access, mint personal Agent Token, run MCP tool calls |
| **Window 3** | **Approver** | `approver@agentgate.test` | `approver` | `LEAD_DEVELOPER` (can approve) | Review pending approval requests and approve/deny with a required comment |

---

## 2. Running the Automated Step-by-Step Playwright Demo

The Playwright demo script opens all three browser windows automatically, highlights the active persona and step in an on-screen banner, executes real MCP calls against `http://localhost:3000/mcp`, and pauses at every demo checkpoint so you can narrate and advance at your own pace.

```sh
# Launch in Playwright Debug Mode (opens Playwright Inspector for step-by-step control)
pnpm exec playwright test -c apps/web-e2e/playwright.demo.config.mts --debug
```

- Click **Resume (`F8`)** in the Playwright Inspector to advance from one showcase checkpoint to the next.
- Click **Step over (`F10`)** if you want to walk through individual clicks and form entries line by line.
- Optional environment overrides:
  - `DEMO_BASE_URL` (default `http://localhost:4200`)
  - `DEMO_MCP_URL` (default `http://localhost:3000/mcp`)
  - `DEMO_UPSTREAM_MCP_URL` (default `http://localhost:4000/mcp`)
  - `DEMO_SLOW_MO` (default `350` ms between UI actions so the audience can follow every click)

---

## 3. End-User Showcase Walkthrough

### Phase 1 — Security Foundations & Admin Overview *(Window 1: Admin)*

1. **Unauthenticated Guard**: Open `http://localhost:4200` → automatically redirects to `/login`.
2. **Admin Sign-In & First-Login Password Rotation**:
   - Sign in as `admin@agentgate.test`.
   - If signing in with the seeded temporary password for the first time, AgentGate forces a password update on `/change-password` before granting console access.
3. **Workspace Overview (`/dashboard`)**:
   - Point out the full Admin navigation bar: **Overview**, **My access**, **Approvals**, **Servers & tools**, **Roles & policies**, **Users**, **Audit**.
   - Highlight the baseline metrics: **Tool calls today**, **Denied today**, **Pending approvals**, **Active users**, **Most-used tools**, and **Recent activity**.

---

### Phase 2 — User Governance *(Window 1: Admin)*

4. **Users Page (`/users`)**:
   - Navigate to **Users**.
   - Show the directory of accounts, console roles (`admin`, `approver`, `member`), active status badges, and `Password change required` indicators.
   - Note key safety controls:
     - Admins can create accounts with temporary passwords and **Deactivate / Activate** access immediately.
     - Self-deactivation is disabled for the currently signed-in admin.
     - Creating a user grants **zero** MCP tool access until an MCP role is assigned (default-deny).

---

### Phase 3 — MCP Server Registration & Default-Safe Tool Onboarding *(Window 1: Admin)*

5. **Register Upstream Server (`/servers`)**:
   - Navigate to **Servers & tools**.
   - Register the demo PostgreSQL MCP server:
     - **Name**: `Demo Postgres`
     - **Tool prefix**: `demo`
     - **Environment**: `Development` *(note: Production HTTP servers enforce HTTPS)*
     - **Transport**: `Streamable HTTP`
     - **Server URL**: `http://localhost:4000/mcp`
     - **Credentials**: `{}` *(mention that any provided headers/env secrets are encrypted with AES-256-GCM and never returned by the API)*
6. **Discover & Review Tools**:
   - Click **Discover**, then **View tools**.
   - Highlight the **default-safe posture**: newly discovered tools (`list_tables`, `query`) start **disabled** and **Unrated**.
   - Configure both tools for the demo:
     - `list_tables` → Risk: **Low**, tick **Enabled**, click **Save**.
     - `query` → Risk: **Medium**, tick **Enabled**, click **Save**.
   - *(Optional talking point)*: Show **Replace credentials** to explain secret rotation without read-back.

---

### Phase 4 — Role Hierarchy & Fine-Grained Policies *(Window 1: Admin)*

7. **Inspect Role Catalog & Grants (`/roles`)**:
   - Navigate to **Roles & policies**.
   - Show the **Role catalog** and inheritance chain: `INTERN` ← `DEVELOPER` ← `LEAD_DEVELOPER` (with `Can approve = Yes`), plus `ENG_MANAGER`, `DBA`, and `SECURITY_ADMIN`.
   - Select `member@agentgate.test` under **Grant or revoke a role** to show their `DEVELOPER` grant (and `approver@agentgate.test` for `LEAD_DEVELOPER`).
8. **Create Live Policies** *(take effect immediately via PostgreSQL `NOTIFY`)*:
   - **Policy 1 — Allow with Argument Rule (SQL Allowlist)**:
     - Role: `DEVELOPER`
     - Tool pattern: `demo__query`
     - Effect: **Allow**
     - Reason: `Allow read-only SELECT queries for developers`
     - Argument rules: `[{"argument":"sql","operator":"SQL_STATEMENT_IN","value":["SELECT"]}]`
   - **Policy 2 — Human-in-the-Loop Approval**:
     - Role: `DEVELOPER`
     - Tool pattern: `demo__list_tables`
     - Effect: **Approval required**
     - Approver role: `LEAD_DEVELOPER`
     - Reason: `Schema inspection requires lead developer approval`

---

### Phase 5 — Cross-User Switch: Member View & Agent Token *(Switch to Window 2: Member)*

9. **Member Sign-In & Scoped Navigation**:
   - Switch to **Window 2** and sign in as `member@agentgate.test` (completing first-login password change if prompted).
   - Point out the **least-privilege navigation**: Member only sees **My access** and **Approvals** (no Overview, Servers, Roles, Users, or Audit).
10. **Effective Access Inspection (`/my-access`)**:
    - Show **Effective roles**: `DEVELOPER` (*Direct*) and `INTERN` (*Inherited depth 1*).
    - Show **Effective tool policies**: the exact `demo__query` (**ALLOW**) and `demo__list_tables` (**APPROVAL_REQUIRED · LEAD_DEVELOPER**) rules Admin just created!
11. **Mint a Personal Agent Token**:
    - Under **Agent tokens**, create a token named `demo-vscode-agent`.
    - Highlight the **one-time secret display** (`ag_...`) and ready-to-copy client snippets for **VS Code**, **Cursor**, and **Claude Desktop**.

---

### Phase 6 — Live MCP Agent Calls: Allow, Deny & Approval Gate *(Window 2: Member)*

Using the freshly created Agent Token against `http://localhost:3000/mcp`:

12. **Tool Discovery (`tools/list`)**:
    - The agent only receives enabled & policy-permitted tools: `demo__list_tables` and `demo__query`.
13. **Case A — Allowed Call (`demo__query` with `SELECT 1 AS demo_ok`)**:
    - Matches `ALLOW` + `SQL_STATEMENT_IN: ["SELECT"]` → **succeeds immediately** and returns `[{"demo_ok":1}]`.
14. **Case B — Blocked by Argument Rule (`demo__query` with `DELETE FROM users`)**:
    - Fails the `SQL_STATEMENT_IN` argument rule → **denied immediately** by AgentGate before ever reaching PostgreSQL.
15. **Case C — Gated by Approval Policy (`demo__list_tables`)**:
    - Matches `APPROVAL_REQUIRED` → gateway creates **Approval request `#<N>`** (valid 30 minutes, bound to requester + tool + SHA-256 hash of canonical arguments) and asks the agent to wait for `LEAD_DEVELOPER` approval.

---

### Phase 7 — Cross-User Switch: Approver Decision *(Switch to Window 3: Approver)*

16. **Approver Sign-In & Inbox (`/approvals`)**:
    - Switch to **Window 3** and sign in as `approver@agentgate.test` (completing first-login password change if prompted).
    - Open **Approvals** and click **Refresh inbox**.
    - Request `#<N>` for `demo__list_tables` requested by `member@agentgate.test` appears immediately.
17. **Privacy-Preserving Review & Decision**:
    - Highlight that **tool arguments are intentionally not stored or displayed** — approvers verify intent with the requester.
    - Show that **Approve** and **Deny** stay disabled until a **Decision comment (required)** is entered.
    - Enter a comment (e.g. `Approved for end-user demo`) and click **Approve**.
    - Confirmation notice appears (`Request #<N> was approved.`) and the inbox clears (`You're all caught up`).

---

### Phase 8 — Cross-User Switch: Retry & Single-Use Replay Protection *(Switch to Window 2: Member)*

18. **Retry Approved Call (`demo__list_tables`)**:
    - Switch back to **Window 2** and retry the identical `demo__list_tables` call.
    - **Succeeds** and returns the live PostgreSQL public tables list!
19. **Replay Protection Check**:
    - Retry `demo__list_tables` a second time → **Denied** (`has already been used`), proving each approval is strictly single-use.

---

### Phase 9 — Cross-User Switch: Admin Audit Trail & Live Dashboard *(Switch to Window 1: Admin)*

20. **Append-Only Audit Explorer (`/audit`)**:
    - Switch back to **Window 1** and open **Audit**.
    - Show every call logged newest-first with **Time**, **User & Token ID**, **Tool**, **Decision** (`allow`, `deny`, `approval_required`), **Outcome**, **Reason**, and **Latency (ms)** — with zero arguments or payloads stored.
    - Demonstrate filtering by **Decision** (e.g. `Deny` or `Approval required`) or **Tool** (`demo__list_tables`).
21. **Updated Overview Dashboard (`/dashboard`)**:
    - Return to **Overview** and click **Refresh**.
    - Show updated **Tool calls today**, **Denied today**, **Pending approvals** (back to `0`), **Most-used tools**, and **Recent activity**.

---

### Phase 10 — Instant Token Revocation *(Switch to Window 2: Member)*

22. **Revoke Agent Token (`/my-access`)**:
    - Switch to **Window 2**, click **Revoke** next to `demo-vscode-agent`.
    - Attempt an MCP call with the revoked token → immediately rejected with **`401 Unauthorized`**.
