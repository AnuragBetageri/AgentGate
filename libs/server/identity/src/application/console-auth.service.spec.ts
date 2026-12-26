import type { Clock, IdGenerator } from '@agentgate/shared-util';
import { PasswordReuseError } from '../domain/identity-errors';
import { ConsoleAuthService } from './console-auth.service';
import type {
  ConsoleTokenService,
  CreateUserRecord,
  PasswordHasher,
  SessionPrincipal,
  SessionRepository,
  UserAccount,
  UserProfile,
  UserRepository,
} from './ports/identity.repository';

class FakeClock implements Clock {
  now(): Date {
    return new Date('2026-12-26T12:00:00.000Z');
  }
}

class SequenceIds implements IdGenerator {
  private counter = 0;
  next(): string {
    this.counter += 1;
    return `00000000-0000-0000-0000-${String(this.counter).padStart(12, '0')}`;
  }
}

class FakePasswordHasher implements PasswordHasher {
  hash(password: string): Promise<string> {
    return Promise.resolve(`hash:${password}`);
  }
  verify(passwordHash: string, password: string): Promise<boolean> {
    return Promise.resolve(passwordHash === `hash:${password}`);
  }
}

class FakeConsoleTokens implements ConsoleTokenService {
  sign(): Promise<string> {
    return Promise.resolve('jwt');
  }
  verify(): Promise<undefined> {
    return Promise.resolve(undefined);
  }
}

class InMemoryIdentityStore implements UserRepository, SessionRepository {
  readonly users = new Map<string, UserAccount>();
  readonly sessions = new Map<
    string,
    { userId: string; expiresAt: Date; revokedAt: Date | null }
  >();

  findUserByEmail(email: string): Promise<UserAccount | undefined> {
    return Promise.resolve([...this.users.values()].find((user) => user.email === email));
  }
  findUserById(userId: string): Promise<UserAccount | undefined> {
    return Promise.resolve(this.users.get(userId));
  }
  createUser(input: CreateUserRecord): Promise<UserProfile> {
    const account: UserAccount = {
      id: 'user-1',
      email: input.email,
      passwordHash: input.passwordHash,
      consoleRole: input.consoleRole,
      isActive: true,
      mustChangePassword: true,
      createdAt: new Date('2026-12-26T12:00:00.000Z'),
    };
    this.users.set(account.id, account);
    return Promise.resolve(account);
  }
  bootstrapAdmin(input: CreateUserRecord): Promise<UserProfile> {
    return this.createUser(input);
  }
  listUsers(): Promise<UserProfile[]> {
    return Promise.resolve([...this.users.values()]);
  }
  setUserActive(userId: string, isActive: boolean): Promise<boolean> {
    const user = this.users.get(userId);
    if (!user) return Promise.resolve(false);
    this.users.set(userId, { ...user, isActive });
    return Promise.resolve(true);
  }
  changePassword(userId: string, passwordHash: string, keepSessionId?: string): Promise<void> {
    const user = this.users.get(userId);
    if (user) {
      this.users.set(userId, { ...user, passwordHash, mustChangePassword: false });
    }
    for (const [sessionId, session] of this.sessions.entries()) {
      if (session.userId === userId && sessionId !== keepSessionId && session.revokedAt === null) {
        this.sessions.set(sessionId, {
          ...session,
          revokedAt: new Date('2026-12-26T12:00:00.000Z'),
        });
      }
    }
    return Promise.resolve();
  }
  createSession(sessionId: string, userId: string, expiresAt: Date): Promise<void> {
    this.sessions.set(sessionId, { userId, expiresAt, revokedAt: null });
    return Promise.resolve();
  }
  findSessionPrincipal(sessionId: string): Promise<SessionPrincipal | undefined> {
    const session = this.sessions.get(sessionId);
    const user = session ? this.users.get(session.userId) : undefined;
    if (!session || !user) return Promise.resolve(undefined);
    return Promise.resolve({
      id: user.id,
      email: user.email,
      consoleRole: user.consoleRole,
      isActive: user.isActive,
      mustChangePassword: user.mustChangePassword,
      createdAt: user.createdAt,
      sessionId,
      sessionExpiresAt: session.expiresAt,
      sessionRevokedAt: session.revokedAt,
    });
  }
  revokeSession(sessionId: string): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (session) {
      this.sessions.set(sessionId, { ...session, revokedAt: new Date('2026-12-26T12:00:00.000Z') });
    }
    return Promise.resolve();
  }
}

describe('ConsoleAuthService.changePassword', () => {
  it('rejects reusing the current temporary password without clearing mustChangePassword', async () => {
    const store = new InMemoryIdentityStore();
    await store.createUser({
      email: 'member@agentgate.test',
      passwordHash: 'hash:temporary-pass-123',
      consoleRole: 'member',
    });
    const service = new ConsoleAuthService(
      store,
      store,
      new FakePasswordHasher(),
      new FakeConsoleTokens(),
      new FakeClock(),
      new SequenceIds(),
      'hash:dummy',
    );

    await expect(
      service.changePassword('user-1', 'temporary-pass-123', 'temporary-pass-123', 'session-1'),
    ).rejects.toBeInstanceOf(PasswordReuseError);
    expect(store.users.get('user-1')?.mustChangePassword).toBe(true);
  });

  it('revokes other sessions when changing password while keeping the current session active', async () => {
    const store = new InMemoryIdentityStore();
    await store.createUser({
      email: 'member@agentgate.test',
      passwordHash: 'hash:temporary-pass-123',
      consoleRole: 'member',
    });
    const expiresAt = new Date('2026-12-26T13:00:00.000Z');
    await store.createSession('session-current', 'user-1', expiresAt);
    await store.createSession('session-stolen', 'user-1', expiresAt);
    const service = new ConsoleAuthService(
      store,
      store,
      new FakePasswordHasher(),
      new FakeConsoleTokens(),
      new FakeClock(),
      new SequenceIds(),
      'hash:dummy',
    );

    await service.changePassword(
      'user-1',
      'temporary-pass-123',
      'new-strong-password-456',
      'session-current',
    );

    expect(store.users.get('user-1')?.mustChangePassword).toBe(false);
    expect(store.sessions.get('session-current')?.revokedAt).toBeNull();
    expect(store.sessions.get('session-stolen')?.revokedAt).not.toBeNull();
  });
});
