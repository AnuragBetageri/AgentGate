import { vi } from 'vitest';
import type { CreateUserRecord, UserProfile } from '@agentgate/server-identity';
import type { AccessRole } from '@agentgate/server-access';
import { seedDemoData, type DemoSeedDependencies, type DemoSeedPasswords } from './seed-demo-data';

const passwords: DemoSeedPasswords = {
  admin: 'admin-demo-password',
  approver: 'approver-demo-password',
  member: 'member-demo-password',
};

const roles: AccessRole[] = [
  { key: 'DEVELOPER', name: 'Developer', parentRole: null, canApprove: false, isAdmin: false },
  {
    key: 'LEAD_DEVELOPER',
    name: 'Lead Developer',
    parentRole: 'DEVELOPER',
    canApprove: true,
    isAdmin: false,
  },
];

describe('seedDemoData', () => {
  it('creates local demo accounts and assigns approval-capable roles idempotently', async () => {
    const fixture = createFixture();

    await seedDemoData(fixture.dependencies, 'development', passwords);
    await seedDemoData(fixture.dependencies, 'development', passwords);

    expect(fixture.identity.bootstrapAdmin).toHaveBeenCalledTimes(1);
    expect(fixture.identity.createUser).toHaveBeenCalledTimes(2);
    expect(fixture.access.assignUserRole).toHaveBeenCalledTimes(4);
    expect(fixture.access.assignUserRole).toHaveBeenCalledWith(
      'member@agentgate.test',
      'DEVELOPER',
      'admin@agentgate.test',
      null,
    );
    expect(fixture.access.assignUserRole).toHaveBeenCalledWith(
      'approver@agentgate.test',
      'LEAD_DEVELOPER',
      'admin@agentgate.test',
      null,
    );
  });

  it('refuses production before reading or creating any demo data', async () => {
    const fixture = createFixture();

    await expect(seedDemoData(fixture.dependencies, 'production', passwords)).rejects.toThrow(
      'disabled in production',
    );

    expect(fixture.identity.listUsers).not.toHaveBeenCalled();
    expect(fixture.passwordHasher.hash).not.toHaveBeenCalled();
  });

  it('requires migrations to provide the roles needed by the demo', async () => {
    const fixture = createFixture([]);

    await expect(seedDemoData(fixture.dependencies, 'development', passwords)).rejects.toThrow(
      'Run database migrations',
    );

    expect(fixture.identity.createUser).not.toHaveBeenCalled();
  });
});

function createFixture(seedRoles: AccessRole[] = roles) {
  const users: UserProfile[] = [];
  const create = vi.fn(async (input: CreateUserRecord) => {
    const user = profile(input);
    users.push(user);
    return user;
  });
  const bootstrap = vi.fn(async (input: CreateUserRecord) => {
    const user = profile(input);
    users.push(user);
    return user;
  });
  const identity = {
    listUsers: vi.fn(async () => [...users]),
    createUser: create,
    bootstrapAdmin: bootstrap,
  };
  const access = {
    listRoles: vi.fn(async () => seedRoles),
    assignUserRole: vi.fn(async () => true),
  };
  const passwordHasher = { hash: vi.fn(async (password: string) => `hashed:${password}`) };

  return {
    dependencies: { identity, access, passwordHasher } satisfies DemoSeedDependencies,
    identity,
    access,
    passwordHasher,
  };
}

function profile(input: CreateUserRecord): UserProfile {
  return {
    id: input.email,
    email: input.email,
    consoleRole: input.consoleRole,
    isActive: true,
    mustChangePassword: true,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
  };
}
