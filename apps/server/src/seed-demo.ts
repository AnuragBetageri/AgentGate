import { createDatabaseClient } from '@agentgate/server-db';
import { Argon2PasswordHasher, PostgresIdentityRepository } from '@agentgate/server-identity';
import { PostgresAccessRepository } from '@agentgate/server-access';
import { loadEnvironment } from '@agentgate/server-platform';
import { seedDemoData, type DemoSeedPasswords } from './seed-demo-data';

function requiredPassword(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is required; the demo seeder never uses default passwords`);
  }
  return value;
}

async function main(): Promise<void> {
  const environment = loadEnvironment();
  if (!environment.databaseUrl) {
    throw new Error('AG_DATABASE_URL is required to seed the demo accounts');
  }
  const passwords: DemoSeedPasswords = {
    admin: requiredPassword('AG_DEMO_ADMIN_PASSWORD'),
    approver: requiredPassword('AG_DEMO_APPROVER_PASSWORD'),
    member: requiredPassword('AG_DEMO_MEMBER_PASSWORD'),
  };
  const database = createDatabaseClient(environment.databaseUrl);
  try {
    await seedDemoData(
      {
        identity: new PostgresIdentityRepository(database.pool),
        access: new PostgresAccessRepository(database.pool),
        passwordHasher: new Argon2PasswordHasher(),
      },
      environment.nodeEnv,
      passwords,
    );
    console.info(
      'Demo accounts ready: admin@agentgate.test, approver@agentgate.test, member@agentgate.test. Passwords are not printed.',
    );
  } finally {
    await database.pool.end();
  }
}

void main().catch((error: unknown) => {
  console.error('Demo seeding failed', error);
  process.exitCode = 1;
});
