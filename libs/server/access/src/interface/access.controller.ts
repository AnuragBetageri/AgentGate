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
  AccessAdminService,
  AccessTargetNotFoundError,
  InvalidApprovalPolicyError,
  InvalidRoleExpiryError,
} from '../application/access-admin.service';
import { argumentRuleSchema, policyEffectSchema } from '../application/argument-rule.schema';
import {
  AccessRepository,
  type CreateAccessPermission,
} from '../application/ports/access.repository';

const userIdSchema = z.string().uuid();
const roleKeySchema = z.string().regex(/^[A-Z][A-Z0-9_]*$/);
const permissionIdSchema = z.string().uuid();
const assignmentSchema = z.object({
  expiresAt: z
    .string()
    .datetime({ offset: true })
    .transform((value) => new Date(value))
    .nullable()
    .optional(),
});
const permissionSchema = z.object({
  role: roleKeySchema,
  toolPattern: z
    .string()
    .regex(/^[A-Za-z0-9_*:-]+$/)
    .max(200),
  effect: policyEffectSchema,
  rules: z.array(argumentRuleSchema).default([]),
  approverRole: roleKeySchema.optional(),
  reason: z.string().max(500).optional(),
});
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
  constructor(@Inject(AccessAdminService) private readonly admin: AccessAdminService) {}

  @Get('roles')
  listRoles() {
    return this.admin.listRoles();
  }

  @Get('permissions')
  listPermissions() {
    return this.admin.listPermissions();
  }

  @Post('permissions')
  async createPermission(@Body() body: unknown) {
    const permission = parse(permissionBodySchema, body);
    try {
      return await this.admin.createPermission(permission);
    } catch (error) {
      throw mapAccessError(error);
    }
  }

  @Delete('permissions/:permissionId')
  @HttpCode(204)
  async deletePermission(@Param('permissionId') rawPermissionId: string): Promise<void> {
    const permissionId = parse(permissionIdSchema, rawPermissionId);
    try {
      await this.admin.deletePermission(permissionId);
    } catch (error) {
      throw mapAccessError(error);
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
    const grantedBy = request.consoleUser?.id;
    if (!grantedBy) {
      throw new Error('Console authentication guard did not attach the authenticated user');
    }
    try {
      return await this.admin.assignUserRole(userId, roleKey, grantedBy, expiresAt);
    } catch (error) {
      throw mapAccessError(error);
    }
  }

  @Delete('users/:userId/roles/:roleKey')
  @HttpCode(204)
  async revokeRole(
    @Param('userId') rawUserId: string,
    @Param('roleKey') rawRoleKey: string,
  ): Promise<void> {
    const userId = parse(userIdSchema, rawUserId);
    const roleKey = parse(roleKeySchema, rawRoleKey);
    try {
      await this.admin.revokeUserRole(userId, roleKey);
    } catch (error) {
      throw mapAccessError(error);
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

function mapAccessError(error: unknown): unknown {
  if (error instanceof InvalidRoleExpiryError || error instanceof InvalidApprovalPolicyError) {
    return new BadRequestException(error.message);
  }
  if (error instanceof AccessTargetNotFoundError) {
    return new NotFoundException(error.message);
  }
  return error;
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
