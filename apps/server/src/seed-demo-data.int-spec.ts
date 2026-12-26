import { resolve } from 'node:path';
import { startTestPostgres } from '@agentgate/server-testing';
import {
  createDatabaseClient,
  runDatabaseMigrations,
  type DatabaseClient,
} from '@agentgate/server-db';
import { Argon2PasswordHasher, PostgresIdentityRepository } from '@agentgate/server-identity';
import { PostgresAccessRepository } from '@agentgate/server-access';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { seedDemoData } from './seed-demo-data';

describe('demo seed PostgreSQL integration', () => {
  let container: StartedPostgreSqlContainer;
  let database: DatabaseClient;
  let identity: PostgresIdentityRepository;
  let access: PostgresAccessRepository;

  beforeAll(async () => {
    container = await startTestPostgres();
    database = createDatabaseClient(container.getConnectionUri());
    await runDatabaseMigrations(database, resolve(process.cwd(), 'libs/server/db/src/migrations'));
    identity = new PostgresIdentityRepository(database.pool);
    access = new PostgresAccessRepository(database.pool);
  }, 90_000);

  afterAll(async () => {
    await database?.pool.end();
    await container?.stop();
  });

  it('creates demo users and effective grants in PostgreSQL, then safely reuses them', async () => {
    const passwords = {
      admin: 'demo-admin-password',
      approver: 'demo-approver-password',
      member: 'demo-member-password',
    };
    const dependencies = { identity, access, passwordHasher: new Argon2PasswordHasher() };

    await seedDemoData(dependencies, 'test', passwords);
    await seedDemoData(dependencies, 'test', passwords);

    const users = await identity.listUsers();
    expect(users.map((user) => user.email).sort()).toEqual(
      ['admin@agentgate.test', 'approver@agentgate.test', 'member@agentgate.test'].sort(),
    );

    const member = await identity.findUserByEmail('member@agentgate.test');
    const approver = await identity.findUserByEmail('approver@agentgate.test');
    if (!member || !approver) {
      throw new Error('Demo seeder did not create its member and approver accounts');
    }
    expect(member).toMatchObject({ consoleRole: 'member', mustChangePassword: true });
    expect(approver).toMatchObject({ consoleRole: 'approver', mustChangePassword: true });

    expect(await access.listUserRoles(member.id)).toEqual([{ role: 'DEVELOPER', expiresAt: null }]);
    expect(await access.listUserRoles(approver!.id)).toEqual([
      { role: 'LEAD_DEVELOPER', expiresAt: null },
    ]);
  }, 90_000);
});
