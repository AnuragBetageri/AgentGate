import {
  Body,
  BadRequestException,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Req,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { IdentityApplicationService } from '../../application/identity-application.service';
import { consoleRoles } from '../../domain/console-role';
import { IdentityExceptionFilter } from './identity-exception.filter';
import { ConsoleAuthGuard, type ConsoleRequest } from './console-auth.guard';
import { ConsoleRoleGuard, RequireConsoleRoles } from './console-role.guard';
import { PasswordChangedGuard } from './password-changed.guard';

const loginSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(1).max(512),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(512),
  newPassword: z.string().min(1).max(512),
});

const createUserSchema = z.object({
  email: z.string().email().max(254),
  temporaryPassword: z.string().min(1).max(512),
  consoleRole: z.enum(consoleRoles),
});

const userStatusSchema = z.object({ isActive: z.boolean() });
const userIdSchema = z.string().uuid();

const createAgentTokenSchema = z.object({
  name: z.string().min(1).max(100),
  expiresAt: z
    .string()
    .datetime({ offset: true })
    .transform((value) => new Date(value)),
});

@Controller('auth')
@UseFilters(IdentityExceptionFilter)
export class IdentityAuthController {
  constructor(
    @Inject(IdentityApplicationService) private readonly identity: IdentityApplicationService,
  ) {}

  @Post('login')
  @HttpCode(200)
  login(@Body() body: unknown) {
    const input = parseBody(loginSchema, body);
    return this.identity.login(input.email, input.password);
  }

  @Get('me')
  @UseGuards(ConsoleAuthGuard)
  me(@Req() request: ConsoleRequest) {
    const user = requireConsoleUser(request);
    return {
      id: user.id,
      email: user.email,
      consoleRole: user.consoleRole,
      isActive: user.isActive,
      mustChangePassword: user.mustChangePassword,
      createdAt: user.createdAt,
    };
  }

  @Post('change-password')
  @HttpCode(204)
  @UseGuards(ConsoleAuthGuard)
  async changePassword(@Req() request: ConsoleRequest, @Body() body: unknown): Promise<void> {
    const input = parseBody(changePasswordSchema, body);
    await this.identity.changePassword(
      requireConsoleUser(request).id,
      input.currentPassword,
      input.newPassword,
    );
  }

  @Post('logout')
  @HttpCode(204)
  @UseGuards(ConsoleAuthGuard)
  logout(@Req() request: ConsoleRequest): Promise<void> {
    return this.identity.logout(requireConsoleUser(request).sessionId);
  }
}

@Controller('users')
@UseFilters(IdentityExceptionFilter)
@UseGuards(ConsoleAuthGuard, ConsoleRoleGuard, PasswordChangedGuard)
@RequireConsoleRoles('admin')
export class IdentityUsersController {
  constructor(
    @Inject(IdentityApplicationService) private readonly identity: IdentityApplicationService,
  ) {}

  @Get()
  list() {
    return this.identity.listUsers();
  }

  @Post()
  create(@Body() body: unknown) {
    const input = parseBody(createUserSchema, body);
    return this.identity.createUser(input.email, input.temporaryPassword, input.consoleRole);
  }

  @Patch(':id/status')
  async setStatus(
    @Param('id') rawUserId: string,
    @Req() request: ConsoleRequest,
    @Body() body: unknown,
  ): Promise<{ isActive: boolean }> {
    const input = parseBody(userStatusSchema, body);
    const userId = parseBody(userIdSchema, rawUserId);
    await this.identity.setUserActive(userId, input.isActive, requireConsoleUser(request).id);
    return input;
  }
}

@Controller('agent-tokens')
@UseFilters(IdentityExceptionFilter)
@UseGuards(ConsoleAuthGuard, PasswordChangedGuard)
export class IdentityAgentTokensController {
  constructor(
    @Inject(IdentityApplicationService) private readonly identity: IdentityApplicationService,
  ) {}

  @Get()
  list(@Req() request: ConsoleRequest) {
    return this.identity.listAgentTokens(requireConsoleUser(request).id);
  }

  @Post()
  create(@Req() request: ConsoleRequest, @Body() body: unknown) {
    const input = parseBody(createAgentTokenSchema, body);
    return this.identity.createAgentToken(
      requireConsoleUser(request).id,
      input.name,
      input.expiresAt,
    );
  }

  @Delete(':id')
  @HttpCode(204)
  revoke(@Req() request: ConsoleRequest, @Param('id') rawTokenId: string): Promise<void> {
    const tokenId = parseBody(userIdSchema, rawTokenId);
    return this.identity.revokeAgentToken(tokenId, requireConsoleUser(request).id);
  }
}

function parseBody<T extends z.ZodType>(schema: T, body: unknown): z.infer<T> {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new BadRequestException(
      `Invalid request body: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`,
    );
  }
  return parsed.data;
}

function requireConsoleUser(request: ConsoleRequest) {
  if (!request.consoleUser) {
    throw new Error('Console authentication guard did not attach the authenticated user');
  }
  return request.consoleUser;
}
