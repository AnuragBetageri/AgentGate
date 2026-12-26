import {
  Body,
  BadRequestException,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import {
  ConsoleAuthGuard,
  ConsoleRoleGuard,
  PasswordChangedGuard,
  RequireConsoleRoles,
  type ConsoleRequest,
} from '@agentgate/server-identity';
import {
  AccessRepository,
  type CreateAccessPermission,
} from '../application/ports/access.repository';

const userIdSchema = z.string().uuid();
const roleKeySchema = z.string().regex(/^[A-Z][A-Z0-9_]*$/);
const permissionIdSchema = z.string().uuid();
const sqlStatements = [
  'SELECT',
  'INSERT',
  'UPDATE',
  'DELETE',
  'DROP',
  'TRUNCATE',
  'ALTER',
  'COPY',
  'GRANT',
  'REVOKE',
] as const;
const argumentRuleSchema = z.discriminatedUnion('operator', [
  z.object({
    argument: z.string().min(1).max(100),
    operator: z.literal('ARG_EQUALS'),
    value: z.union([z.string(), z.number(), z.boolean(), z.null()]),
  }),
  z.object({
    argument: z.string().min(1).max(100),
    operator: z.literal('SQL_STATEMENT_IN'),
    value: z.array(z.enum(sqlStatements)).min(1),
  }),
]);
const assignmentSchema = z.object({
  expiresAt: z
    .string()
    .datetime({ offset: true })
    .transform((value) => new Date(value))
    .nullable()
    .optional(),
});
const permissionSchema = z
  .object({
    role: roleKeySchema,
    toolPattern: z
      .string()
      .regex(/^[A-Za-z0-9_*:-]+$/)
      .max(200),
    effect: z.enum(['ALLOW', 'DENY', 'APPROVAL_REQUIRED']),
    rules: z.array(argumentRuleSchema).default([]),
    approverRole: roleKeySchema.optional(),
    reason: z.string().max(500).optional(),
  })
  .refine(
    (permission) =>
      (permission.effect === 'APPROVAL_REQUIRED') === (permission.approverRole !== undefined),
    { message: 'Approval policies require an approver role; other policies must not specify one' },
  );
const permissionBodySchema = permissionSchema.transform((permission): CreateAccessPermission => ({
  role: permission.role,
  toolPattern: permission.toolPattern,
  effect: permission.effect,
  rules: permission.rules,
  ...(permission.approverRole === undefined ? {} : { approverRole: permission.approverRole }),
  ...(permission.reason === undefined ? {} : { reason: permission.reason }),
}));

@Controller('access')
@UseGuards(ConsoleAuthGuard, ConsoleRoleGuard, PasswordChangedGuard)
@RequireConsoleRoles('admin')
export class AccessController {
  constructor(@Inject(AccessRepository) private readonly repository: AccessRepository) {}

  @Get('roles')
  listRoles() {
    return this.repository.listRoles();
  }

  @Get('permissions')
  listPermissions() {
    return this.repository.listPermissions();
  }

  @Post('permissions')
  async createPermission(@Body() body: unknown) {
    const permission = parse(permissionBodySchema, body);
    const id = await this.repository.createPermission(permission);
    if (!id) {
      throw new NotFoundException('Role or approver role not found');
    }
    return { id, ...permission };
  }

  @Delete('permissions/:permissionId')
  @HttpCode(204)
  async deletePermission(@Param('permissionId') rawPermissionId: string): Promise<void> {
    const permissionId = parse(permissionIdSchema, rawPermissionId);
    if (!(await this.repository.deletePermission(permissionId))) {
      throw new NotFoundException('Permission not found');
    }
  }

  @Get('users/:userId/roles')
  listUserRoles(@Param('userId') rawUserId: string) {
    const userId = parse(userIdSchema, rawUserId);
    return this.repository.listUserRoles(userId);
  }

  @Put('users/:userId/roles/:roleKey')
  async assignRole(
    @Param('userId') rawUserId: string,
    @Param('roleKey') rawRoleKey: string,
    @Req() request: ConsoleRequest,
    @Body() body: unknown,
  ) {
    const userId = parse(userIdSchema, rawUserId);
    const roleKey = parse(roleKeySchema, rawRoleKey);
    const input = parse(assignmentSchema, body);
    const expiresAt = input.expiresAt ?? null;
    if (expiresAt && expiresAt.getTime() <= Date.now()) {
      throw new BadRequestException('Role grant expiry must be in the future');
    }
    const grantedBy = request.consoleUser?.id;
    if (!grantedBy) {
      throw new Error('Console authentication guard did not attach the authenticated user');
    }
    if (!(await this.repository.assignUserRole(userId, roleKey, grantedBy, expiresAt))) {
      throw new NotFoundException('User or role not found');
    }
    return { userId, role: roleKey, expiresAt };
  }

  @Delete('users/:userId/roles/:roleKey')
  @HttpCode(204)
  async revokeRole(
    @Param('userId') rawUserId: string,
    @Param('roleKey') rawRoleKey: string,
  ): Promise<void> {
    const userId = parse(userIdSchema, rawUserId);
    const roleKey = parse(roleKeySchema, rawRoleKey);
    if (!(await this.repository.revokeUserRole(userId, roleKey))) {
      throw new NotFoundException('User role grant not found');
    }
  }
}

@Controller('access')
@UseGuards(ConsoleAuthGuard, PasswordChangedGuard)
export class CurrentAccessController {
  constructor(@Inject(AccessRepository) private readonly repository: AccessRepository) {}

  @Get('me')
  async current(@Req() request: ConsoleRequest) {
    const userId = request.consoleUser?.id;
    if (!userId) {
      throw new Error('Console authentication guard did not attach the authenticated user');
    }
    const snapshot = await this.repository.loadPolicySnapshot(userId);
    return {
      roles: Object.entries(snapshot.roleDepths).map(([key, depth]) => ({ key, depth })),
      permissions: snapshot.permissions,
    };
  }
}

function parse<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new BadRequestException(
      `Invalid request: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`,
    );
  }
  return parsed.data;
}
