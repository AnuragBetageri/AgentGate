import {
  assertPasswordPolicy,
  type ConsoleRole,
  type CreateUserRecord,
  type IdentityRepository,
  type PasswordHasher,
  type UserProfile,
} from '@agentgate/server-identity';
import type { AccessRepository, AccessRole } from '@agentgate/server-access';

const demoAccounts = {
  admin: { email: 'admin@agentgate.test', consoleRole: 'admin' },
  approver: { email: 'approver@agentgate.test', consoleRole: 'approver' },
  member: { email: 'member@agentgate.test', consoleRole: 'member' },
} as const satisfies Record<string, { email: string; consoleRole: ConsoleRole }>;

export interface DemoSeedPasswords {
  readonly admin: string;
  readonly approver: string;
  readonly member: string;
}

export interface DemoSeedDependencies {
  readonly identity: Pick<IdentityRepository, 'listUsers' | 'createUser' | 'bootstrapAdmin'>;
  readonly access: Pick<AccessRepository, 'listRoles' | 'assignUserRole'>;
  readonly passwordHasher: Pick<PasswordHasher, 'hash'>;
}

export async function seedDemoData(
  dependencies: DemoSeedDependencies,
  nodeEnv: string,
  passwords: DemoSeedPasswords,
): Promise<void> {
  if (nodeEnv === 'production') {
    throw new Error('The demo seed is disabled in production');
  }
  for (const password of Object.values(passwords)) {
    assertPasswordPolicy(password);
  }

  const roles = await dependencies.access.listRoles();
  requireDemoRoles(roles);

  const usersByEmail = new Map(
    (await dependencies.identity.listUsers()).map((user) => [user.email.toLowerCase(), user]),
  );
  const ensureUser = async (
    account: (typeof demoAccounts)[keyof typeof demoAccounts],
    password: string,
  ): Promise<UserProfile> => {
    const existing = usersByEmail.get(account.email);
    if (existing) {
      if (existing.consoleRole !== account.consoleRole || !existing.isActive) {
        throw new Error(`Existing demo account has unexpected status: ${account.email}`);
      }
      return existing;
    }

    const input: CreateUserRecord = {
      email: account.email,
      passwordHash: await dependencies.passwordHasher.hash(password),
      consoleRole: account.consoleRole,
    };
    const user =
      account.email === demoAccounts.admin.email && usersByEmail.size === 0
        ? await dependencies.identity.bootstrapAdmin(input)
        : await dependencies.identity.createUser(input);
    usersByEmail.set(account.email, user);
    return user;
  };

  const admin = await ensureUser(demoAccounts.admin, passwords.admin);
  const approver = await ensureUser(demoAccounts.approver, passwords.approver);
  const member = await ensureUser(demoAccounts.member, passwords.member);

  for (const [user, role] of [
    [member, 'DEVELOPER'],
    [approver, 'LEAD_DEVELOPER'],
  ] as const) {
    if (!(await dependencies.access.assignUserRole(user.id, role, admin.id, null))) {
      throw new Error(`Unable to assign the ${role} demo role to ${user.email}`);
    }
  }
}

function requireDemoRoles(roles: readonly AccessRole[]): void {
  const roleByKey = new Map(roles.map((role) => [role.key, role]));
  if (!roleByKey.has('DEVELOPER')) {
    throw new Error('Run database migrations before applying the demo seed');
  }
  if (!roleByKey.get('LEAD_DEVELOPER')?.canApprove) {
    throw new Error('The LEAD_DEVELOPER role must exist and be eligible to approve');
  }
}
