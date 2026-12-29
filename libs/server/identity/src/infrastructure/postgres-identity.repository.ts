import type { Pool, QueryResultRow } from 'pg';
import {
  BootstrapUnavailableError,
  DuplicateEmailError,
  LastAdminDeactivationError,
  UserNotFoundError,
} from '../domain/identity-errors';
import type { ConsoleRole } from '../domain/console-role';
import {
  type AgentTokenRecord,
  type AgentTokenRepository,
  type AgentTokenStatus,
  type CreateAgentTokenRecord,
  type CreateUserRecord,
  type SessionPrincipal,
  type SessionRepository,
  type UserAccount,
  type UserProfile,
  type UserRepository,
} from '../application/ports/identity.repository';

interface UserRow extends QueryResultRow {
  id: string;
  email: string;
  password_hash: string;
  console_role: ConsoleRole;
  is_active: boolean;
  must_change_password: boolean;
  created_at: Date;
}

interface ProfileRow extends QueryResultRow {
  id: string;
  email: string;
  console_role: ConsoleRole;
  is_active: boolean;
  must_change_password: boolean;
  created_at: Date;
}

interface SessionPrincipalRow extends ProfileRow {
  session_id: string;
  session_expires_at: Date;
  session_revoked_at: Date | null;
}

interface AgentTokenRow extends QueryResultRow {
  id: string;
  user_id: string;
  name: string;
  created_at: Date;
  expires_at: Date;
  revoked_at: Date | null;
}

interface AgentTokenStatusRow extends QueryResultRow {
  id: string;
  user_id: string;
  user_is_active: boolean;
  expires_at: Date;
  revoked_at: Date | null;
}

export class PostgresIdentityRepository
  implements UserRepository, SessionRepository, AgentTokenRepository
{
  constructor(private readonly pool: Pool) {}

  async findUserByEmail(email: string): Promise<UserAccount | undefined> {
    const result = await this.pool.query<UserRow>(
      `SELECT id, email, password_hash, console_role, is_active, must_change_password, created_at
       FROM users WHERE lower(email) = lower($1)`,
      [email],
    );
    return result.rows[0] ? mapUser(result.rows[0]) : undefined;
  }

  async findUserById(userId: string): Promise<UserAccount | undefined> {
    const result = await this.pool.query<UserRow>(
      `SELECT id, email, password_hash, console_role, is_active, must_change_password, created_at
       FROM users WHERE id = $1`,
      [userId],
    );
    return result.rows[0] ? mapUser(result.rows[0]) : undefined;
  }

  async createUser(input: CreateUserRecord): Promise<UserProfile> {
    try {
      const result = await this.pool.query<ProfileRow>(
        `INSERT INTO users (email, password_hash, console_role)
         VALUES ($1, $2, $3)
         RETURNING id, email, console_role, is_active, must_change_password, created_at`,
        [input.email, input.passwordHash, input.consoleRole],
      );
      const row = result.rows[0];
      if (!row) {
        throw new Error('PostgreSQL did not return the created user');
      }
      return mapProfile(row);
    } catch (error) {
      if (isUniqueViolation(error, 'users_email_lower_idx')) {
        throw new DuplicateEmailError();
      }
      throw error;
    }
  }

  async bootstrapAdmin(input: CreateUserRecord): Promise<UserProfile> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT pg_advisory_xact_lock(hashtext('agentgate-first-admin'))`);
      const users = await client.query<{ count: string }>(
        'SELECT count(*)::text AS count FROM users',
      );
      if (Number(users.rows[0]?.count ?? 0) > 0) {
        throw new BootstrapUnavailableError();
      }

      const result = await client.query<ProfileRow>(
        `INSERT INTO users (email, password_hash, console_role)
         VALUES ($1, $2, 'admin')
         RETURNING id, email, console_role, is_active, must_change_password, created_at`,
        [input.email, input.passwordHash],
      );
      const row = result.rows[0];
      if (!row) {
        throw new Error('PostgreSQL did not return the bootstrapped admin');
      }
      await client.query('COMMIT');
      return mapProfile(row);
    } catch (error) {
      await client.query('ROLLBACK');
      if (isUniqueViolation(error, 'users_email_lower_idx')) {
        throw new BootstrapUnavailableError();
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async listUsers(): Promise<UserProfile[]> {
    const result = await this.pool.query<ProfileRow>(
      `SELECT id, email, console_role, is_active, must_change_password, created_at
       FROM users ORDER BY created_at, id`,
    );
    return result.rows.map(mapProfile);
  }

  async setUserActive(userId: string, isActive: boolean): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const user = await client.query<{ console_role: ConsoleRole; is_active: boolean }>(
        'SELECT console_role, is_active FROM users WHERE id = $1 FOR UPDATE',
        [userId],
      );
      const current = user.rows[0];
      if (!current) {
        await client.query('ROLLBACK');
        return false;
      }
      if (!isActive && current.console_role === 'admin' && current.is_active) {
        await client.query(
          `SELECT pg_advisory_xact_lock(hashtext('agentgate-admin-status-change'))`,
        );
        const admins = await client.query<{ count: string }>(
          `SELECT count(*)::text AS count FROM users
           WHERE console_role = 'admin' AND is_active = true`,
        );
        if (Number(admins.rows[0]?.count ?? 0) <= 1) {
          throw new LastAdminDeactivationError();
        }
      }
      const result = await client.query<{ id: string }>(
        'UPDATE users SET is_active = $2, updated_at = now() WHERE id = $1 RETURNING id',
        [userId, isActive],
      );
      if (!result.rows[0]) {
        await client.query('ROLLBACK');
        return false;
      }
      if (!isActive) {
        await client.query(
          'UPDATE console_sessions SET revoked_at = COALESCE(revoked_at, now()) WHERE user_id = $1',
          [userId],
        );
        await client.query(
          'UPDATE agent_tokens SET revoked_at = COALESCE(revoked_at, now()) WHERE user_id = $1',
          [userId],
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

  async changePassword(
    userId: string,
    passwordHash: string,
    keepSessionId?: string,
  ): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query(
        `UPDATE users
         SET password_hash = $2, must_change_password = false, updated_at = now()
         WHERE id = $1`,
        [userId, passwordHash],
      );
      if (result.rowCount === 0) {
        throw new UserNotFoundError();
      }
      if (keepSessionId) {
        await client.query(
          `UPDATE console_sessions
           SET revoked_at = COALESCE(revoked_at, now())
           WHERE user_id = $1 AND id <> $2`,
          [userId, keepSessionId],
        );
      } else {
        await client.query(
          `UPDATE console_sessions
           SET revoked_at = COALESCE(revoked_at, now())
           WHERE user_id = $1`,
          [userId],
        );
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async createSession(sessionId: string, userId: string, expiresAt: Date): Promise<void> {
    await this.pool.query(
      'INSERT INTO console_sessions (id, user_id, expires_at) VALUES ($1, $2, $3)',
      [sessionId, userId, expiresAt],
    );
  }

  async findSessionPrincipal(sessionId: string): Promise<SessionPrincipal | undefined> {
    const result = await this.pool.query<SessionPrincipalRow>(
      `SELECT u.id, u.email, u.console_role, u.is_active, u.must_change_password, u.created_at,
              s.id AS session_id, s.expires_at AS session_expires_at, s.revoked_at AS session_revoked_at
       FROM console_sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.id = $1`,
      [sessionId],
    );
    const row = result.rows[0];
    return row
      ? {
          ...mapProfile(row),
          sessionId: row.session_id,
          sessionExpiresAt: row.session_expires_at,
          sessionRevokedAt: row.session_revoked_at,
        }
      : undefined;
  }

  async revokeSession(sessionId: string): Promise<void> {
    await this.pool.query(
      'UPDATE console_sessions SET revoked_at = COALESCE(revoked_at, now()) WHERE id = $1',
      [sessionId],
    );
  }

  async createAgentToken(input: CreateAgentTokenRecord): Promise<AgentTokenRecord> {
    const result = await this.pool.query<AgentTokenRow>(
      `INSERT INTO agent_tokens (user_id, name, token_hash, expires_at)
       VALUES ($1, $2, $3, $4)
       RETURNING id, user_id, name, created_at, expires_at, revoked_at`,
      [input.userId, input.name, input.tokenHash, input.expiresAt],
    );
    const row = result.rows[0];
    if (!row) {
      throw new Error('PostgreSQL did not return the created agent token');
    }
    return mapAgentToken(row);
  }

  async listAgentTokens(userId: string): Promise<AgentTokenRecord[]> {
    const result = await this.pool.query<AgentTokenRow>(
      `SELECT id, user_id, name, created_at, expires_at, revoked_at
       FROM agent_tokens WHERE user_id = $1 ORDER BY created_at DESC, id`,
      [userId],
    );
    return result.rows.map(mapAgentToken);
  }

  async revokeAgentToken(tokenId: string, userId: string): Promise<boolean> {
    const result = await this.pool.query(
      `UPDATE agent_tokens SET revoked_at = COALESCE(revoked_at, now())
       WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL
       RETURNING id`,
      [tokenId, userId],
    );
    return result.rows.length > 0;
  }

  async findAgentTokenByHash(tokenHash: string): Promise<AgentTokenStatus | undefined> {
    const result = await this.pool.query<AgentTokenStatusRow>(
      `SELECT t.id, t.user_id, u.is_active AS user_is_active, t.expires_at, t.revoked_at
       FROM agent_tokens t
       JOIN users u ON u.id = t.user_id
       WHERE t.token_hash = $1`,
      [tokenHash],
    );
    const row = result.rows[0];
    return row ? mapAgentTokenStatus(row) : undefined;
  }

  async findAgentTokensByIds(tokenIds: readonly string[]): Promise<AgentTokenStatus[]> {
    if (tokenIds.length === 0) {
      return [];
    }
    const result = await this.pool.query<AgentTokenStatusRow>(
      `SELECT t.id, t.user_id, u.is_active AS user_is_active, t.expires_at, t.revoked_at
       FROM agent_tokens t
       JOIN users u ON u.id = t.user_id
       WHERE t.id = ANY($1::uuid[])`,
      [tokenIds],
    );
    return result.rows.map(mapAgentTokenStatus);
  }
}

function mapAgentTokenStatus(row: AgentTokenStatusRow): AgentTokenStatus {
  return {
    tokenId: row.id,
    userId: row.user_id,
    userIsActive: row.user_is_active,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
  };
}

function mapUser(row: UserRow): UserAccount {
  return {
    ...mapProfile(row),
    passwordHash: row.password_hash,
  };
}

function mapProfile(row: ProfileRow): UserProfile {
  return {
    id: row.id,
    email: row.email,
    consoleRole: row.console_role,
    isActive: row.is_active,
    mustChangePassword: row.must_change_password,
    createdAt: row.created_at,
  };
}

function mapAgentToken(row: AgentTokenRow): AgentTokenRecord {
  return {
    id: row.id,
    userId: row.user_id,
    name: row.name,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
  };
}

function isUniqueViolation(error: unknown, constraint: string): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  return (
    'code' in error &&
    'constraint' in error &&
    error.code === '23505' &&
    error.constraint === constraint
  );
}
