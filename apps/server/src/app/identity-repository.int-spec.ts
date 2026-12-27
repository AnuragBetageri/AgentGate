import { resolve } from 'node:path';
import { startTestPostgres } from '@agentgate/server-testing';
import {
  createDatabaseClient,
  runDatabaseMigrations,
  type DatabaseClient,
} from '@agentgate/server-db';
import {
  Argon2PasswordHasher,
  BootstrapUnavailableError,
  DuplicateEmailError,
  hashAgentToken,
  LastAdminDeactivationError,
  PostgresIdentityRepository,
  type CreateUserRecord,
} from '@agentgate/server-identity';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';

describe('PostgresIdentityRepository', () => {
  let container: StartedPostgreSqlContainer;
  let database: DatabaseClient;
  let repository: PostgresIdentityRepository;
  let hasher: Argon2PasswordHasher;

  beforeAll(async () => {
    container = await startTestPostgres();
    database = createDatabaseClient(container.getConnectionUri());
    await runDatabaseMigrations(database, resolve(process.cwd(), 'libs/server/db/src/migrations'));
    repository = new PostgresIdentityRepository(database.pool);
    hasher = new Argon2PasswordHasher();
  }, 90_000);

  afterAll(async () => {
    await database?.pool.end();
    await container?.stop();
  });

  it('bootstraps exactly one admin and prevents removal of the last active admin', async () => {
    const admin = await repository.bootstrapAdmin({
      email: 'First.Admin@agentgate.test',
      passwordHash: await hasher.hash('first-admin-temporary-password'),
      consoleRole: 'admin',
    });

    expect(admin).toMatchObject({
      email: 'First.Admin@agentgate.test',
      consoleRole: 'admin',
      isActive: true,
      mustChangePassword: true,
    });
    expect(admin).not.toHaveProperty('passwordHash');
    await expect(
      repository.bootstrapAdmin({
        email: 'second-admin@agentgate.test',
        passwordHash: await hasher.hash('second-admin-temporary-password'),
        consoleRole: 'admin',
      }),
    ).rejects.toBeInstanceOf(BootstrapUnavailableError);
    await expect(repository.setUserActive(admin.id, false)).rejects.toBeInstanceOf(
      LastAdminDeactivationError,
    );
  });

  it('persists user, session and token state without exposing token hashes', async () => {
    const memberInput: CreateUserRecord = {
      email: 'member@agentgate.test',
      passwordHash: await hasher.hash('member-temporary-password'),
      consoleRole: 'member',
    };
    const member = await repository.createUser(memberInput);
    expect(member).not.toHaveProperty('passwordHash');

    await expect(
      repository.createUser({ ...memberInput, email: 'MEMBER@agentgate.test' }),
    ).rejects.toBeInstanceOf(DuplicateEmailError);

    const sessionId = 'c5b128ea-02fb-482f-a243-9afe6b8bf0e9';
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
    await repository.createSession(sessionId, member.id, expiresAt);
    const token = `ag_${'a'.repeat(43)}`;
    const tokenHash = hashAgentToken(token);
    const agentToken = await repository.createAgentToken({
      userId: member.id,
      name: 'integration token',
      tokenHash,
      expiresAt,
    });

    expect(agentToken).not.toHaveProperty('tokenHash');
    expect(agentToken).not.toHaveProperty('token');
    await expect(repository.findAgentTokenByHash(tokenHash)).resolves.toMatchObject({
      userId: member.id,
      userIsActive: true,
      revokedAt: null,
    });

    expect(await repository.setUserActive(member.id, false)).toBe(true);
    await expect(repository.findAgentTokenByHash(tokenHash)).resolves.toMatchObject({
      userId: member.id,
      userIsActive: false,
      revokedAt: expect.any(Date),
    });
    await expect(repository.findSessionPrincipal(sessionId)).resolves.toMatchObject({
      id: member.id,
      sessionRevokedAt: expect.any(Date),
    });
    expect(await repository.setUserActive(member.id, false)).toBe(true);
    expect(await repository.setUserActive('00000000-0000-0000-0000-000000000000', false)).toBe(
      false,
    );
  });
});
