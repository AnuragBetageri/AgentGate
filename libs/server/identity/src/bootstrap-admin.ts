import { createDatabaseClient } from '@agentgate/server-db';
import { loadEnvironment } from '@agentgate/server-platform';
import { BootstrapAdminUseCase } from './application/bootstrap-admin.use-case';
import { Argon2PasswordHasher } from './infrastructure/argon2-password-hasher';
import { PostgresIdentityRepository } from './infrastructure/postgres-identity.repository';

async function main(): Promise<void> {
  const { databaseUrl } = loadEnvironment();
  const email = process.env['AG_BOOTSTRAP_ADMIN_EMAIL']?.trim().toLowerCase();
  const password = process.env['AG_BOOTSTRAP_ADMIN_PASSWORD'];
  if (!databaseUrl) {
    throw new Error('AG_DATABASE_URL is required to bootstrap the first admin');
  }
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('AG_BOOTSTRAP_ADMIN_EMAIL must be a valid email address');
  }
  if (!password) {
    throw new Error('AG_BOOTSTRAP_ADMIN_PASSWORD is required to bootstrap the first admin');
  }
  const database = createDatabaseClient(databaseUrl);
  try {
    const hasher = new Argon2PasswordHasher();
    const useCase = new BootstrapAdminUseCase(
      new PostgresIdentityRepository(database.pool),
      hasher,
    );
    const user = await useCase.execute(email, password);
    console.info(`Created first admin account: ${user.email}`);
  } finally {
    await database.pool.end();
  }
}

void main().catch((error: unknown) => {
  console.error('First admin bootstrap failed', error);
  process.exitCode = 1;
});
