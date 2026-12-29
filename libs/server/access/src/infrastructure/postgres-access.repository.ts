import type { OnModuleDestroy } from '@nestjs/common';
import type { Pool, PoolClient, QueryResultRow } from 'pg';
import type { ArgumentRule, PolicyEffect, PolicyPermission } from '@agentgate/server-policy-engine';
import { argumentRulesSchema, policyEffectSchema } from '../application/argument-rule.schema';
import {
  AccessRepository,
  type AccessPermission,
  type AccessPolicySnapshot,
  type AccessRole,
  type AccessUserRole,
  type CreateAccessPermission,
} from '../application/ports/access.repository';

interface PolicyRow extends QueryResultRow {
  role_key: string;
  role_depth: number;
  permission_id: string | null;
  tool_pattern: string | null;
  effect: string | null;
  argument_rules: unknown;
  approver_role: string | null;
  reason: string | null;
}

interface RoleRow extends QueryResultRow {
  key: string;
  name: string;
  parent_role: string | null;
  can_approve: boolean;
  is_admin: boolean;
}

interface PermissionRow extends QueryResultRow {
  id: string;
  role: string;
  tool_pattern: string;
  effect: string;
  argument_rules: unknown;
  approver_role: string | null;
  reason: string | null;
}

interface UserRoleRow extends QueryResultRow {
  role: string;
  expires_at: Date | null;
}

interface CachedSnapshot {
  readonly expiresAt: number;
  readonly snapshot: AccessPolicySnapshot;
}

const SNAPSHOT_TTL_MS = 1_000;
const MAX_CACHED_USERS = 1_000;

export class PostgresAccessRepository extends AccessRepository implements OnModuleDestroy {
  private readonly snapshots = new Map<string, CachedSnapshot>();
  private listener: PoolClient | undefined;
  private listenerPromise: Promise<void> | undefined;

  constructor(private readonly pool: Pool) {
    super();
  }

  private async openListener(): Promise<void> {
    const listener = await this.pool.connect();
    try {
      await listener.query('LISTEN access_changed');
    } catch (error) {
      listener.release();
      throw error;
    }
    listener.on('notification', this.handleNotification);
    listener.on('error', this.handleListenerError);
    this.listener = listener;
  }

  async onModuleDestroy(): Promise<void> {
    const listener = this.listener;
    this.listener = undefined;
    if (!listener) {
      return;
    }
    listener.removeListener('notification', this.handleNotification);
    listener.removeListener('error', this.handleListenerError);
    try {
      await listener.query('UNLISTEN access_changed');
    } finally {
      listener.release();
    }
  }

  async loadPolicySnapshot(userId: string, serverPrefix?: string): Promise<AccessPolicySnapshot> {
    if (serverPrefix === undefined) {
      await this.ensureListener();
      const cached = this.snapshots.get(userId);
      if (cached && cached.expiresAt > Date.now()) {
        return cached.snapshot;
      }
    }

    const result = await this.pool.query<PolicyRow>(
      `WITH RECURSIVE active_grants(role_id) AS (
         SELECT role_id FROM user_roles
         WHERE user_id = $1 AND (expires_at IS NULL OR expires_at > now())
         UNION
         SELECT request.role_id FROM temporary_access_requests request
         WHERE request.user_id = $1 AND request.decision = 'APPROVE' AND request.expires_at > now()
           AND (request.team_id IS NULL OR EXISTS (
             SELECT 1 FROM mcp_servers server
             JOIN access_team_members member ON member.team_id = server.owner_team_id
             WHERE server.prefix = $2 AND server.owner_team_id = request.team_id AND member.user_id = $1
           ))
       ),
       inherited_roles (role_id, depth, path) AS (
         SELECT r.id, 0, ARRAY[r.id]
         FROM active_grants ur
         JOIN roles r ON r.id = ur.role_id
         UNION ALL
         SELECT parent.id, child.depth + 1, child.path || parent.id
         FROM inherited_roles child
         JOIN roles current_node ON current_node.id = child.role_id
         JOIN roles parent ON parent.id = current_node.parent_role_id
         WHERE NOT parent.id = ANY(child.path)
       ),
       role_depths AS (
         SELECT role_id, min(depth)::int AS depth
         FROM inherited_roles
         GROUP BY role_id
       )
       SELECT role.key AS role_key, depth.depth AS role_depth,
              permission.id AS permission_id,
              permission.tool_pattern, permission.effect, permission.argument_rules,
              approver.key AS approver_role, permission.reason
       FROM role_depths depth
       JOIN roles role ON role.id = depth.role_id
       LEFT JOIN role_permissions permission ON permission.role_id = role.id
       LEFT JOIN roles approver ON approver.id = permission.approver_role_id
       ORDER BY depth.depth, role.key, permission.created_at, permission.id`,
      [userId, serverPrefix ?? null],
    );

    const roleDepths: Record<string, number> = {};
    const permissions: PolicyPermission[] = [];
    for (const row of result.rows) {
      roleDepths[row.role_key] = row.role_depth;
      if (row.permission_id === null || row.tool_pattern === null || row.effect === null) {
        continue;
      }
      if (!isPolicyEffect(row.effect)) {
        throw new TypeError(`Unsupported stored access policy effect: ${row.effect}`);
      }
      permissions.push({
        role: row.role_key,
        toolPattern: row.tool_pattern,
        effect: row.effect,
        rules: parseArgumentRules(row.argument_rules),
        ...(row.approver_role === null ? {} : { approverRole: row.approver_role }),
        ...(row.reason === null ? {} : { reason: row.reason }),
      });
    }

    const snapshot = { roleDepths, permissions };
    if (serverPrefix === undefined) {
      if (this.snapshots.size >= MAX_CACHED_USERS) {
        this.snapshots.clear();
      }
      this.snapshots.set(userId, {
        expiresAt: Date.now() + SNAPSHOT_TTL_MS,
        snapshot,
      });
    }
    return snapshot;
  }

  async listRoles(): Promise<AccessRole[]> {
    const result = await this.pool.query<RoleRow>(
      `SELECT role.key, role.name, parent.key AS parent_role, role.can_approve, role.is_admin
       FROM roles role
       LEFT JOIN roles parent ON parent.id = role.parent_role_id
       ORDER BY role.key`,
    );
    return result.rows.map((row) => ({
      key: row.key,
      name: row.name,
      parentRole: row.parent_role,
      canApprove: row.can_approve,
      isAdmin: row.is_admin,
    }));
  }

  async listPermissions(): Promise<AccessPermission[]> {
    const result = await this.pool.query<PermissionRow>(
      `SELECT permission.id, role.key AS role, permission.tool_pattern, permission.effect,
              permission.argument_rules, approver.key AS approver_role, permission.reason
       FROM role_permissions permission
       JOIN roles role ON role.id = permission.role_id
       LEFT JOIN roles approver ON approver.id = permission.approver_role_id
       ORDER BY role.key, permission.tool_pattern, permission.created_at, permission.id`,
    );
    return result.rows.map((row) => {
      if (!isPolicyEffect(row.effect)) {
        throw new TypeError(`Unsupported stored access policy effect: ${row.effect}`);
      }
      return {
        id: row.id,
        role: row.role,
        toolPattern: row.tool_pattern,
        effect: row.effect,
        rules: parseArgumentRules(row.argument_rules),
        ...(row.approver_role === null ? {} : { approverRole: row.approver_role }),
        ...(row.reason === null ? {} : { reason: row.reason }),
      };
    });
  }

  async createPermission(permission: CreateAccessPermission): Promise<string | undefined> {
    const result = await this.pool.query<{ id: string }>(
      `INSERT INTO role_permissions
         (role_id, tool_pattern, effect, argument_rules, approver_role_id, reason)
       SELECT role.id, $2, $3, $4::jsonb, approver.id, $6
       FROM roles role
       LEFT JOIN roles approver ON approver.key = $5
       WHERE role.key = $1
         AND ($5::text IS NULL OR (approver.id IS NOT NULL AND approver.can_approve))
       RETURNING id`,
      [
        permission.role,
        permission.toolPattern,
        permission.effect,
        JSON.stringify(permission.rules),
        permission.approverRole ?? null,
        permission.reason ?? null,
      ],
    );
    this.snapshots.clear();
    return result.rows[0]?.id;
  }

  async deletePermission(permissionId: string): Promise<boolean> {
    const result = await this.pool.query(
      'DELETE FROM role_permissions WHERE id = $1 RETURNING id',
      [permissionId],
    );
    this.snapshots.clear();
    return result.rows.length > 0;
  }

  async listUserRoles(userId: string): Promise<AccessUserRole[]> {
    const result = await this.pool.query<UserRoleRow>(
      `SELECT role.key AS role, user_role.expires_at
       FROM user_roles user_role
       JOIN roles role ON role.id = user_role.role_id
       WHERE user_role.user_id = $1
       ORDER BY role.key`,
      [userId],
    );
    return result.rows.map((row) => ({ role: row.role, expiresAt: row.expires_at }));
  }

  async assignUserRole(
    userId: string,
    roleKey: string,
    grantedBy: string,
    expiresAt: Date | null,
  ): Promise<boolean> {
    const result = await this.pool.query(
      `INSERT INTO user_roles (user_id, role_id, granted_by, expires_at)
       SELECT user_record.id, role.id, $3, $4
       FROM users user_record CROSS JOIN roles role
       WHERE user_record.id = $1 AND role.key = $2
       ON CONFLICT (user_id, role_id) DO UPDATE
         SET granted_by = EXCLUDED.granted_by,
             expires_at = EXCLUDED.expires_at,
             created_at = now()
       RETURNING user_id`,
      [userId, roleKey, grantedBy, expiresAt],
    );
    this.snapshots.delete(userId);
    return result.rowCount !== 0;
  }

  async revokeUserRole(userId: string, roleKey: string): Promise<boolean> {
    const result = await this.pool.query(
      `DELETE FROM user_roles ur
       USING roles role
       WHERE ur.role_id = role.id AND ur.user_id = $1 AND role.key = $2
       RETURNING ur.user_id`,
      [userId, roleKey],
    );
    this.snapshots.delete(userId);
    return result.rowCount !== 0;
  }

  private readonly handleNotification = (): void => {
    this.snapshots.clear();
  };

  private readonly handleListenerError = (): void => {
    this.snapshots.clear();
    const listener = this.listener;
    this.listener = undefined;
    listener?.release(true);
  };

  private ensureListener(): Promise<void> {
    if (this.listener) {
      return Promise.resolve();
    }
    if (!this.listenerPromise) {
      this.listenerPromise = this.openListener().finally(() => {
        this.listenerPromise = undefined;
      });
    }
    return this.listenerPromise;
  }
}

function isPolicyEffect(effect: string): effect is PolicyEffect {
  return policyEffectSchema.safeParse(effect).success;
}

function parseArgumentRules(value: unknown): readonly ArgumentRule[] {
  const parsed: unknown = typeof value === 'string' ? JSON.parse(value) : value;
  const result = argumentRulesSchema.safeParse(parsed);
  if (!result.success) {
    throw new TypeError(
      `Stored policy argument rules are invalid: ${result.error.issues.map((issue) => issue.message).join('; ')}`,
    );
  }
  return result.data;
}
