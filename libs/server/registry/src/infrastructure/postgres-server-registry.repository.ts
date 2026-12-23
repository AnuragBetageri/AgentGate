import type { Pool, QueryResultRow } from 'pg';
import { ToolSchema, type Tool } from '@modelcontextprotocol/sdk/types.js';
import {
  ServerRegistryRepository,
  type EnabledRegistryTool,
  type RegisterServerInput,
  type RegistryServer,
  type RegistryTool,
  type ServerConfiguration,
  type ToolRiskLevel,
} from '../application/ports/server-registry.repository';
import type { EncryptedCredentials } from '../application/ports/credential-encryptor';

interface ServerRow extends QueryResultRow {
  id: string;
  name: string;
  prefix: string;
  environment: RegistryServer['environment'];
  transport: RegistryServer['configuration']['transport'];
  configuration: ServerConfiguration;
  created_at: Date;
}

interface CredentialRow extends QueryResultRow {
  ciphertext: Buffer;
  nonce: Buffer;
  auth_tag: Buffer;
}

interface ToolRow extends QueryResultRow {
  definition: unknown;
  enabled: boolean;
  risk_level: ToolRiskLevel | null;
  discovered_at: Date;
}

interface EnabledToolRow extends ToolRow {
  id: string;
  server_name: string;
  prefix: string;
  environment: RegistryServer['environment'];
  transport: RegistryServer['configuration']['transport'];
  configuration: ServerConfiguration;
  server_created_at: Date;
}

export class PostgresServerRegistryRepository extends ServerRegistryRepository {
  constructor(private readonly pool: Pool) {
    super();
  }

  async registerServer(
    input: RegisterServerInput,
    credentials: EncryptedCredentials,
  ): Promise<RegistryServer> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const serverResult = await client.query<ServerRow>(
        `INSERT INTO mcp_servers (name, prefix, environment, transport, configuration)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, name, prefix, environment, transport, configuration, created_at`,
        [
          input.name,
          input.prefix,
          input.environment,
          input.configuration.transport,
          input.configuration,
        ],
      );
      const serverRow = serverResult.rows[0];
      if (!serverRow) {
        throw new Error('MCP server insert returned no row');
      }
      await client.query(
        `INSERT INTO mcp_server_credentials (server_id, ciphertext, nonce, auth_tag)
         VALUES ($1, $2, $3, $4)`,
        [serverRow.id, credentials.ciphertext, credentials.nonce, credentials.authTag],
      );
      await client.query('COMMIT');
      return mapServer(serverRow);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async listServers(): Promise<RegistryServer[]> {
    const result = await this.pool.query<ServerRow>(
      `SELECT id, name, prefix, environment, transport, configuration, created_at
       FROM mcp_servers ORDER BY name`,
    );
    return result.rows.map(mapServer);
  }

  async findServer(serverId: string): Promise<RegistryServer | undefined> {
    const result = await this.pool.query<ServerRow>(
      `SELECT id, name, prefix, environment, transport, configuration, created_at
       FROM mcp_servers WHERE id = $1`,
      [serverId],
    );
    return result.rows[0] ? mapServer(result.rows[0]) : undefined;
  }

  async findConnection(
    serverId: string,
  ): Promise<
    { readonly server: RegistryServer; readonly credentials: EncryptedCredentials } | undefined
  > {
    const result = await this.pool.query<ServerRow & CredentialRow>(
      `SELECT s.id, s.name, s.prefix, s.environment, s.transport, s.configuration, s.created_at,
              c.ciphertext, c.nonce, c.auth_tag
       FROM mcp_servers s
       JOIN mcp_server_credentials c ON c.server_id = s.id
       WHERE s.id = $1`,
      [serverId],
    );
    const row = result.rows[0];
    return row
      ? {
          server: mapServer(row),
          credentials: {
            ciphertext: row.ciphertext,
            nonce: row.nonce,
            authTag: row.auth_tag,
          },
        }
      : undefined;
  }

  async replaceCredentials(serverId: string, credentials: EncryptedCredentials): Promise<boolean> {
    const result = await this.pool.query(
      `INSERT INTO mcp_server_credentials (server_id, ciphertext, nonce, auth_tag)
       SELECT id, $2, $3, $4 FROM mcp_servers WHERE id = $1
       ON CONFLICT (server_id) DO UPDATE
       SET ciphertext = EXCLUDED.ciphertext, nonce = EXCLUDED.nonce, auth_tag = EXCLUDED.auth_tag,
           updated_at = now()
       RETURNING server_id`,
      [serverId, credentials.ciphertext, credentials.nonce, credentials.authTag],
    );
    return result.rowCount === 1;
  }

  async saveDiscoveredTools(serverId: string, tools: readonly Tool[]): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const server = await client.query('SELECT id FROM mcp_servers WHERE id = $1 FOR UPDATE', [
        serverId,
      ]);
      if (server.rowCount !== 1) {
        await client.query('ROLLBACK');
        return false;
      }
      await client.query(
        `UPDATE mcp_tools SET enabled = false, risk_level = NULL
         WHERE server_id = $1 AND NOT (name = ANY($2::text[]))`,
        [serverId, tools.map((tool) => tool.name)],
      );
      for (const tool of tools) {
        await client.query(
          `INSERT INTO mcp_tools (server_id, name, definition)
           VALUES ($1, $2, $3)
           ON CONFLICT (server_id, name) DO UPDATE
           SET enabled = CASE
                 WHEN mcp_tools.definition IS DISTINCT FROM EXCLUDED.definition THEN false
                 ELSE mcp_tools.enabled
               END,
               risk_level = CASE
                 WHEN mcp_tools.definition IS DISTINCT FROM EXCLUDED.definition THEN NULL
                 ELSE mcp_tools.risk_level
               END,
               definition = EXCLUDED.definition, discovered_at = now()`,
          [serverId, tool.name, tool],
        );
      }
      await client.query('COMMIT');
      return true;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async listTools(serverId: string): Promise<RegistryTool[] | undefined> {
    const result = await this.pool.query<ToolRow>(
      `SELECT definition, enabled, risk_level, discovered_at
       FROM mcp_tools WHERE server_id = $1 ORDER BY name`,
      [serverId],
    );
    if (result.rowCount === 0 && !(await this.findServer(serverId))) {
      return undefined;
    }
    return result.rows.map(mapTool);
  }

  async setToolState(
    serverId: string,
    toolName: string,
    enabled: boolean,
    riskLevel: ToolRiskLevel,
  ): Promise<boolean> {
    const result = await this.pool.query(
      `UPDATE mcp_tools SET enabled = $3, risk_level = $4
       WHERE server_id = $1 AND name = $2`,
      [serverId, toolName, enabled, riskLevel],
    );
    return result.rowCount === 1;
  }

  async listEnabledTools(): Promise<EnabledRegistryTool[]> {
    const result = await this.pool.query<EnabledToolRow>(
      `SELECT s.id, s.name AS server_name, s.prefix, s.environment, s.transport,
              s.configuration, s.created_at AS server_created_at,
              t.definition, t.enabled, t.risk_level,
              t.discovered_at
       FROM mcp_servers s
       JOIN mcp_tools t ON t.server_id = s.id
       WHERE t.enabled ORDER BY s.prefix, t.name`,
    );
    return result.rows.map(mapEnabledTool);
  }

  async findEnabledTool(
    prefix: string,
    toolName: string,
  ): Promise<EnabledRegistryTool | undefined> {
    const result = await this.pool.query<EnabledToolRow>(
      `SELECT s.id, s.name AS server_name, s.prefix, s.environment, s.transport,
              s.configuration, s.created_at AS server_created_at,
              t.definition, t.enabled, t.risk_level,
              t.discovered_at
       FROM mcp_servers s
       JOIN mcp_tools t ON t.server_id = s.id
       WHERE s.prefix = $1 AND t.name = $2 AND t.enabled`,
      [prefix, toolName],
    );
    const row = result.rows[0];
    return row ? mapEnabledTool(row) : undefined;
  }
}

function mapServer(row: ServerRow): RegistryServer {
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    environment: row.environment,
    configuration: row.configuration,
    createdAt: row.created_at,
  };
}

function mapTool(row: ToolRow): RegistryTool {
  const definition = ToolSchema.parse(row.definition);
  return {
    ...definition,
    enabled: row.enabled,
    riskLevel: row.risk_level,
    discoveredAt: row.discovered_at,
  };
}

function mapEnabledTool(row: EnabledToolRow): EnabledRegistryTool {
  return {
    server: {
      id: row.id,
      name: row.server_name,
      prefix: row.prefix,
      environment: row.environment,
      configuration: row.configuration,
      createdAt: row.server_created_at,
    },
    tool: mapTool(row),
  };
}
