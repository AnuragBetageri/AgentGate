import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { startTestPostgres } from '@agentgate/server-testing';
import {
  createDatabaseClient,
  runDatabaseMigrations,
  type DatabaseClient,
} from '@agentgate/server-db';
import { Argon2PasswordHasher, hashAgentToken } from '@agentgate/server-identity';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { resolve } from 'node:path';
import { AppModule } from './app.module';
import { configureApp } from './configure-app';

const agentToken = `ag_${'A'.repeat(43)}`;
const adminEmail = 'admin@agentgate.test';
const adminPassword = 'temporary-admin-password';
const jwtSecret = 'integration-jwt-secret-with-at-least-thirty-two-bytes';

describe('MCP gateway integration', () => {
  let container: StartedPostgreSqlContainer;
  let database: DatabaseClient;
  let app: INestApplication;
  let baseUrl: string;
  let apiUrl: string;
  let gatewayUserId: string;
  let adminUserId: string;
  let previousEnvironment: Record<string, string | undefined>;

  beforeAll(async () => {
    container = await startTestPostgres();
    database = createDatabaseClient(container.getConnectionUri());
    await runDatabaseMigrations(database, resolve(process.cwd(), 'libs/server/db/src/migrations'));

    previousEnvironment = {
      AG_DATABASE_URL: process.env['AG_DATABASE_URL'],
      AG_DEMO_DATABASE_URL: process.env['AG_DEMO_DATABASE_URL'],
      AG_JWT_SECRET: process.env['AG_JWT_SECRET'],
    };
    process.env['AG_DATABASE_URL'] = container.getConnectionUri();
    process.env['AG_DEMO_DATABASE_URL'] = container.getConnectionUri();
    process.env['AG_JWT_SECRET'] = jwtSecret;

    const adminHash = await new Argon2PasswordHasher().hash(adminPassword);
    const admin = await database.pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, console_role, must_change_password)
       VALUES ($1, $2, 'admin', false) RETURNING id`,
      [adminEmail, adminHash],
    );
    const seededAdmin = admin.rows[0];
    if (!seededAdmin) {
      throw new Error('Failed to seed the integration admin');
    }
    adminUserId = seededAdmin.id;

    const gatewayUser = await database.pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, console_role, must_change_password)
       VALUES ('gateway@agentgate.test', 'unused-integration-hash', 'member', false)
       RETURNING id`,
    );
    const seededGatewayUser = gatewayUser.rows[0];
    if (!seededGatewayUser) {
      throw new Error('Failed to seed the integration gateway user');
    }
    gatewayUserId = seededGatewayUser.id;
    await database.pool.query(
      `INSERT INTO user_roles (user_id, role_id, granted_by)
       SELECT $1, role.id, $2 FROM roles role WHERE role.key = 'INTERN'`,
      [gatewayUserId, adminUserId],
    );
    await database.pool.query(
      `INSERT INTO role_permissions (role_id, tool_pattern, effect, argument_rules)
       SELECT role.id, permission.tool_pattern, permission.effect, permission.argument_rules::jsonb
       FROM roles role
       CROSS JOIN (VALUES
         ('pgdemo__list_tables', 'ALLOW', '[]'),
         ('pgdemo__query', 'ALLOW', '[{"argument":"sql","operator":"SQL_STATEMENT_IN","value":["SELECT"]}]')
       ) AS permission(tool_pattern, effect, argument_rules)
       WHERE role.key = 'INTERN'`,
    );
    await database.pool.query(
      `INSERT INTO agent_tokens (user_id, name, token_hash, expires_at)
       VALUES ($1, 'integration gateway', $2, now() + interval '1 hour')`,
      [gatewayUserId, hashAgentToken(agentToken)],
    );

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.listen(0);
    baseUrl = await app.getUrl();
    apiUrl = `${baseUrl}/api/v1`;
  }, 90_000);

  afterAll(async () => {
    await app?.close();
    await database?.pool.end();
    await container?.stop();

    for (const [name, value] of Object.entries(previousEnvironment ?? {})) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  });

  it('authenticates, lists and forwards a tool call, then persists its audit event', async () => {
    const client = new Client({ name: 'agentgate-integration', version: '0.1.0' });
    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${agentToken}` } },
    });

    try {
      await client.connect(transport);
      const { tools } = await client.listTools();

      expect(tools.map((tool) => tool.name)).toEqual(['pgdemo__list_tables', 'pgdemo__query']);

      const result = await client.callTool({
        name: 'pgdemo__query',
        arguments: { sql: 'SELECT 1 AS one' },
      });

      expect(result.content).toEqual([{ type: 'text', text: '[{"one":1}]' }]);
      expect(result.isError).not.toBe(true);

      const audit = await database.pool.query(
        `SELECT agent_id, server_prefix, tool_name, decision, outcome
         FROM audit_events
         WHERE tool_name = $1`,
        ['pgdemo__query'],
      );
      expect(audit.rows).toEqual([
        {
          agent_id: gatewayUserId,
          server_prefix: 'pgdemo',
          tool_name: 'pgdemo__query',
          decision: 'allow',
          outcome: 'success',
        },
      ]);

      const denied = await client.callTool({
        name: 'pgdemo__query',
        arguments: { sql: 'DELETE FROM users' },
      });
      expect(denied.isError).toBe(true);
      expect(denied.content).toContainEqual(
        expect.objectContaining({
          text: expect.stringContaining('Denied by AgentGate: No permission allows pgdemo__query'),
        }),
      );
      const denialAudit = await database.pool.query(
        `SELECT decision, outcome FROM audit_events WHERE tool_name = $1 AND decision = 'deny'`,
        ['pgdemo__query'],
      );
      expect(denialAudit.rows).toEqual([{ decision: 'deny', outcome: 'failure' }]);
    } finally {
      await client.close();
    }
  }, 90_000);

  it('forces temporary-password changes and supports personal token lifecycle actions', async () => {
    const invalidLogin = await fetch(`${apiUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: adminEmail, password: 'wrong-password' }),
    });
    expect(invalidLogin.status).toBe(401);

    const adminLogin = await fetch(`${apiUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: adminEmail, password: adminPassword }),
    });
    const adminLoginBody = await adminLogin.json();
    expect(adminLogin.status, JSON.stringify(adminLoginBody)).toBe(200);
    const adminSession = adminLoginBody as { accessToken: string };
    const adminAuthorization = { authorization: `Bearer ${adminSession.accessToken}` };

    const temporaryPassword = 'member-temporary-password';
    const createUser = await fetch(`${apiUrl}/users`, {
      method: 'POST',
      headers: { ...adminAuthorization, 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'member@agentgate.test',
        temporaryPassword,
        consoleRole: 'member',
      }),
    });
    expect(createUser.status).toBe(201);
    const createdUser = (await createUser.json()) as { id: string; mustChangePassword: boolean };
    expect(createdUser.mustChangePassword).toBe(true);

    const rolesResponse = await fetch(`${apiUrl}/access/roles`, {
      headers: adminAuthorization,
    });
    const roles = (await rolesResponse.json()) as Array<{
      key: string;
      parentRole: string | null;
    }>;
    expect(rolesResponse.status).toBe(200);
    expect(roles).toHaveLength(6);
    expect(roles.find((role) => role.key === 'LEAD_DEVELOPER')?.parentRole).toBe('DEVELOPER');

    const grantRole = await fetch(`${apiUrl}/access/users/${createdUser.id}/roles/DEVELOPER`, {
      method: 'PUT',
      headers: { ...adminAuthorization, 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(grantRole.status).toBe(200);
    expect(await grantRole.json()).toMatchObject({
      userId: createdUser.id,
      role: 'DEVELOPER',
      expiresAt: null,
    });

    const revokeRole = await fetch(`${apiUrl}/access/users/${createdUser.id}/roles/DEVELOPER`, {
      method: 'DELETE',
      headers: adminAuthorization,
    });
    expect(revokeRole.status).toBe(204);

    const createPermission = await fetch(`${apiUrl}/access/permissions`, {
      method: 'POST',
      headers: { ...adminAuthorization, 'content-type': 'application/json' },
      body: JSON.stringify({
        role: 'INTERN',
        toolPattern: 'pgdemo__query',
        effect: 'ALLOW',
        rules: [
          {
            argument: 'sql',
            operator: 'SQL_STATEMENT_IN',
            value: ['SELECT'],
          },
        ],
      }),
    });
    expect(createPermission.status).toBe(201);
    const permission = (await createPermission.json()) as { id: string };
    const listedPermissions = await fetch(`${apiUrl}/access/permissions`, {
      headers: adminAuthorization,
    });
    expect(listedPermissions.status).toBe(200);
    expect(
      ((await listedPermissions.json()) as Array<{ id: string }>).some(
        (item) => item.id === permission.id,
      ),
    ).toBe(true);

    const deletePermission = await fetch(`${apiUrl}/access/permissions/${permission.id}`, {
      method: 'DELETE',
      headers: adminAuthorization,
    });
    expect(deletePermission.status).toBe(204);

    const memberLogin = await fetch(`${apiUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'member@agentgate.test', password: temporaryPassword }),
    });
    expect(memberLogin.status).toBe(200);
    const memberSession = (await memberLogin.json()) as {
      accessToken: string;
      mustChangePassword: boolean;
    };
    expect(memberSession.mustChangePassword).toBe(true);
    const memberAuthorization = { authorization: `Bearer ${memberSession.accessToken}` };
    const expiry = new Date(Date.now() + 60 * 60 * 1000).toISOString();

    const blockedTokenCreate = await fetch(`${apiUrl}/agent-tokens`, {
      method: 'POST',
      headers: { ...memberAuthorization, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'blocked', expiresAt: expiry }),
    });
    expect(blockedTokenCreate.status).toBe(403);

    const changePassword = await fetch(`${apiUrl}/auth/change-password`, {
      method: 'POST',
      headers: { ...memberAuthorization, 'content-type': 'application/json' },
      body: JSON.stringify({
        currentPassword: temporaryPassword,
        newPassword: 'member-new-secure-password',
      }),
    });
    expect(changePassword.status).toBe(204);

    const memberUserList = await fetch(`${apiUrl}/users`, {
      headers: memberAuthorization,
    });
    expect(memberUserList.status).toBe(403);

    const createdTokenResponse = await fetch(`${apiUrl}/agent-tokens`, {
      method: 'POST',
      headers: { ...memberAuthorization, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'personal token', expiresAt: expiry }),
    });
    expect(createdTokenResponse.status).toBe(201);
    const createdToken = (await createdTokenResponse.json()) as {
      token: string;
      record: { id: string };
    };
    expect(createdToken.token).toMatch(/^ag_[A-Za-z0-9_-]{43}$/);

    const listedTokens = await fetch(`${apiUrl}/agent-tokens`, {
      headers: memberAuthorization,
    });
    const listedTokenRecords = (await listedTokens.json()) as Array<Record<string, unknown>>;
    expect(listedTokens.status).toBe(200);
    expect(listedTokenRecords).toHaveLength(1);
    expect(JSON.stringify(listedTokenRecords)).not.toContain(createdToken.token);
    expect(JSON.stringify(listedTokenRecords)).not.toContain('token_hash');

    const revokeToken = await fetch(`${apiUrl}/agent-tokens/${createdToken.record.id}`, {
      method: 'DELETE',
      headers: memberAuthorization,
    });
    expect(revokeToken.status).toBe(204);
    const afterRevoke = await fetch(`${apiUrl}/agent-tokens`, {
      headers: memberAuthorization,
    });
    expect((await afterRevoke.json())[0].revokedAt).toBeTruthy();

    const memberAgain = await fetch(`${apiUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'member@agentgate.test',
        password: 'member-new-secure-password',
      }),
    });
    expect(memberAgain.status).toBe(200);

    const logout = await fetch(`${apiUrl}/auth/logout`, {
      method: 'POST',
      headers: memberAuthorization,
    });
    expect(logout.status).toBe(204);
    const currentUserAfterLogout = await fetch(`${apiUrl}/auth/me`, {
      headers: memberAuthorization,
    });
    expect(currentUserAfterLogout.status).toBe(401);

    const adminStillActive = await database.pool.query<{ is_active: boolean }>(
      'SELECT is_active FROM users WHERE id = $1',
      [adminUserId],
    );
    expect(adminStillActive.rows[0]?.is_active).toBe(true);
  });

  it('rejects expired, revoked and inactive-user agent tokens at the gateway', async () => {
    const expiredToken = `ag_${'C'.repeat(43)}`;
    const revokedToken = `ag_${'D'.repeat(43)}`;
    const inactiveToken = `ag_${'E'.repeat(43)}`;

    await database.pool.query(
      `INSERT INTO agent_tokens (user_id, name, token_hash, expires_at)
       VALUES
         ($1, 'expired', $2, now() - interval '1 second'),
         ($1, 'revoked', $3, now() + interval '1 hour')`,
      [gatewayUserId, hashAgentToken(expiredToken), hashAgentToken(revokedToken)],
    );
    await database.pool.query(`UPDATE agent_tokens SET revoked_at = now() WHERE token_hash = $1`, [
      hashAgentToken(revokedToken),
    ]);
    const inactiveUser = await database.pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, console_role, is_active, must_change_password)
       VALUES ('inactive@agentgate.test', 'unused-integration-hash', 'member', false, false)
       RETURNING id`,
    );
    const seededInactiveUser = inactiveUser.rows[0];
    if (!seededInactiveUser) {
      throw new Error('Failed to seed the inactive integration user');
    }
    await database.pool.query(
      `INSERT INTO agent_tokens (user_id, name, token_hash, expires_at)
       VALUES ($1, 'inactive user', $2, now() + interval '1 hour')`,
      [seededInactiveUser.id, hashAgentToken(inactiveToken)],
    );

    for (const token of [expiredToken, revokedToken, inactiveToken]) {
      const response = await fetch(`${baseUrl}/mcp`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
      });
      expect(response.status).toBe(401);
    }
  });
});
