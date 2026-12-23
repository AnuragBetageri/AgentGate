import { resolve } from 'node:path';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { createDatabaseClient, runDatabaseMigrations } from '@agentgate/server-db';
import { startTestPostgres } from '@agentgate/server-testing';
import { Aes256GcmCredentialEncryptor } from './aes-256-gcm.credential-encryptor';
import { PostgresServerRegistryRepository } from './postgres-server-registry.repository';

describe('PostgresServerRegistryRepository', () => {
  it('stores encrypted credentials and keeps newly discovered or changed tools disabled', async () => {
    const container = await startTestPostgres();
    const database = createDatabaseClient(container.getConnectionUri());
    const repository = new PostgresServerRegistryRepository(database.pool);
    const encryptor = new Aes256GcmCredentialEncryptor(Buffer.alloc(32, 11).toString('base64'));

    try {
      await runDatabaseMigrations(
        database,
        resolve(process.cwd(), 'libs/server/db/src/migrations'),
      );
      const server = await repository.registerServer(
        {
          name: 'Registry test upstream',
          prefix: 'registry_test',
          environment: 'development',
          configuration: { transport: 'http', url: 'http://127.0.0.1:4000/mcp' },
        },
        encryptor.encrypt({ authorization: 'Bearer registry-secret' }),
      );

      expect(server.prefix).toBe('registry_test');
      expect(await repository.listServers()).toHaveLength(1);
      const encrypted = await database.pool.query<{ ciphertext: Buffer }>(
        'SELECT ciphertext FROM mcp_server_credentials WHERE server_id = $1',
        [server.id],
      );
      expect(encrypted.rows[0]?.ciphertext.toString('utf8')).not.toContain('registry-secret');
      const stored = await repository.findConnection(server.id);
      expect(stored).toBeDefined();
      if (!stored) {
        throw new Error('Registered server credentials were not persisted');
      }
      expect(encryptor.decrypt(stored.credentials)).toEqual({
        authorization: 'Bearer registry-secret',
      });

      const initialTools: Tool[] = [
        {
          name: 'query',
          title: 'Query',
          inputSchema: { type: 'object', properties: { sql: { type: 'string' } } },
        },
        { name: 'list_tables', inputSchema: { type: 'object' } },
      ];
      expect(await repository.saveDiscoveredTools(server.id, initialTools)).toBe(true);
      expect((await repository.listTools(server.id))?.every((tool) => !tool.enabled)).toBe(true);

      expect(await repository.setToolState(server.id, 'query', true, 'HIGH')).toBe(true);
      expect(await repository.listEnabledTools()).toHaveLength(1);

      expect(await repository.saveDiscoveredTools(server.id, initialTools)).toBe(true);
      expect(await repository.findEnabledTool('registry_test', 'query')).toMatchObject({
        tool: { enabled: true, riskLevel: 'HIGH' },
      });

      const changedTools: Tool[] = [
        {
          name: 'query',
          title: 'Query with a changed description',
          inputSchema: { type: 'object', properties: { sql: { type: 'string' } } },
        },
        ...initialTools.slice(1),
      ];
      expect(await repository.saveDiscoveredTools(server.id, changedTools)).toBe(true);
      expect(await repository.findEnabledTool('registry_test', 'query')).toBeUndefined();
      expect(await repository.listTools(server.id)).toMatchObject([
        { name: 'list_tables', enabled: false, riskLevel: null },
        { name: 'query', enabled: false, riskLevel: null },
      ]);

      expect(await repository.setToolState(server.id, 'list_tables', true, 'LOW')).toBe(true);
      const changedQuery = changedTools.find((tool) => tool.name === 'query');
      if (!changedQuery) {
        throw new Error('Changed query tool fixture is missing');
      }
      expect(await repository.saveDiscoveredTools(server.id, [changedQuery])).toBe(true);
      expect(await repository.findEnabledTool('registry_test', 'list_tables')).toBeUndefined();
    } finally {
      await database.pool.end();
      await container.stop();
    }
  }, 90_000);
});
