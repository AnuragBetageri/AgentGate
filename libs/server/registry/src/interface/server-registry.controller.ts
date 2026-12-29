import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { loadEnvironment } from '@agentgate/server-platform';
import {
  ConsoleAuthGuard,
  ConsoleRoleGuard,
  PasswordChangedGuard,
  RequireConsoleRoles,
} from '@agentgate/server-identity';
import { ServerRegistryService } from '../application/server-registry.service';

const credentialsSchema = z.record(z.string().regex(/^[A-Za-z0-9_-]+$/), z.string().max(8192));
const serverIdSchema = z.string().uuid();
const httpConfigurationSchema = z.object({
  transport: z.literal('http'),
  url: z
    .string()
    .url()
    .refine((value) => {
      const url = new URL(value);
      return (
        (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password
      );
    }, 'must be an HTTP(S) URL without embedded credentials'),
});
const stdioConfigurationSchema = z.object({
  transport: z.literal('stdio'),
  command: z.string().min(1).max(512),
  args: z.array(z.string().max(2048)).max(100),
});
const configurationSchema = z.discriminatedUnion('transport', [
  httpConfigurationSchema,
  stdioConfigurationSchema,
]);
const registerServerSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    prefix: z
      .string()
      .regex(/^[a-z][a-z0-9_-]{1,31}$/)
      .refine((prefix) => !prefix.includes('__')),
    environment: z.enum(['development', 'staging', 'production']),
    configuration: configurationSchema,
    credentials: credentialsSchema.default({}),
  })
  .superRefine((input, context) => {
    if (
      input.environment === 'production' &&
      input.configuration.transport === 'http' &&
      !input.configuration.url.startsWith('https://')
    ) {
      context.addIssue({
        code: 'custom',
        path: ['configuration', 'url'],
        message: 'production HTTP upstreams must use HTTPS',
      });
    }
    if (input.configuration.transport === 'stdio') {
      for (const key of Object.keys(input.credentials)) {
        if (
          !/^[A-Z_][A-Z0-9_]*$/.test(key) ||
          key === 'AG_DEMO_TRANSPORT' ||
          key === 'AG_LOG_LEVEL'
        ) {
          context.addIssue({
            code: 'custom',
            path: ['credentials', key],
            message:
              'stdio credential names must be uppercase and cannot override gateway settings',
          });
        }
      }
    } else {
      for (const [name, value] of Object.entries(input.credentials)) {
        if (/[\r\n]/.test(name) || /[\r\n]/.test(value)) {
          context.addIssue({
            code: 'custom',
            path: ['credentials', name],
            message: 'HTTP credentials cannot contain line breaks',
          });
        }
      }
    }
  });
const credentialsBodySchema = z.object({ credentials: credentialsSchema });
const toolStateSchema = z.object({
  enabled: z.boolean(),
  riskLevel: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']),
});

@Controller('servers')
@UseGuards(ConsoleAuthGuard, ConsoleRoleGuard, PasswordChangedGuard)
@RequireConsoleRoles('admin')
export class ServerRegistryController {
  constructor(@Inject(ServerRegistryService) private readonly registry: ServerRegistryService) {}

  @Get()
  listServers() {
    return this.registry.listServers();
  }

  @Post()
  async registerServer(@Body() body: unknown) {
    const input = parse(registerServerSchema, body);
    if (
      input.configuration.transport === 'http' &&
      !input.configuration.url.startsWith('https://') &&
      loadEnvironment().nodeEnv === 'production'
    ) {
      throw new BadRequestException(
        'HTTP upstreams must use HTTPS when AgentGate runs in production',
      );
    }
    try {
      return await this.registry.register(
        {
          name: input.name,
          prefix: input.prefix,
          environment: input.environment,
          configuration: input.configuration,
        },
        input.credentials,
      );
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException('MCP server name and prefix must be unique');
      }
      throw error;
    }
  }

  @Put(':serverId/credentials')
  async replaceCredentials(@Param('serverId') rawServerId: string, @Body() body: unknown) {
    const serverId = parse(serverIdSchema, rawServerId);
    const input = parse(credentialsBodySchema, body);
    const server = (await this.registry.listServers()).find((item) => item.id === serverId);
    if (!server) {
      throw new NotFoundException('MCP server not found');
    }
    validateCredentials(server.configuration.transport, input.credentials);
    await this.registry.replaceCredentials(serverId, input.credentials);
    return { serverId, updated: true };
  }

  @Post(':serverId/discover')
  async discoverTools(@Param('serverId') rawServerId: string) {
    return this.registry.discoverTools(parse(serverIdSchema, rawServerId));
  }

  @Get(':serverId/tools')
  listTools(@Param('serverId') rawServerId: string) {
    return this.registry.listTools(parse(serverIdSchema, rawServerId));
  }

  @Patch(':serverId/tools/:toolName')
  async setToolState(
    @Param('serverId') rawServerId: string,
    @Param('toolName') toolName: string,
    @Body() body: unknown,
  ) {
    const serverId = parse(serverIdSchema, rawServerId);
    const input = parse(toolStateSchema, body);
    if (toolName.length < 1 || toolName.length > 128) {
      throw new BadRequestException('Invalid MCP tool name');
    }
    await this.registry.setToolState(serverId, toolName, input.enabled, input.riskLevel);
    return { serverId, toolName, ...input };
  }
}

function validateCredentials(
  transport: 'http' | 'stdio',
  credentials: Readonly<Record<string, string>>,
): void {
  for (const [name, value] of Object.entries(credentials)) {
    const validName =
      transport === 'stdio'
        ? /^[A-Z_][A-Z0-9_]*$/.test(name) && name !== 'AG_DEMO_TRANSPORT' && name !== 'AG_LOG_LEVEL'
        : /^[A-Za-z0-9-]+$/.test(name);
    if (!validName || /[\r\n]/.test(value)) {
      throw new BadRequestException(`Invalid ${transport} credential name or value`);
    }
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

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '23505';
}
