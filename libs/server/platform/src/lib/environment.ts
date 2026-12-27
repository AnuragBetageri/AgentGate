import { z } from 'zod';

const EnvironmentSchema = z.object({
  AG_NODE_ENV: z.enum(['development', 'test', 'production']).optional(),
  AG_PORT: z.coerce.number().int().min(1).max(65535).optional(),
  AG_LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).optional(),
  AG_DATABASE_URL: z.string().url().optional(),
  AG_DEMO_DATABASE_URL: z.string().url().optional(),
  AG_JWT_SECRET: z.string().min(32).optional(),
  AG_DEMO_MCP_PREFIX: z
    .string()
    .regex(/^[a-z][a-z0-9_-]*$/)
    .optional(),
  AG_DEMO_MCP_COMMAND: z.string().min(1).optional(),
  AG_DEMO_MCP_ARGS: z
    .string()
    .transform((value, context): string[] => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(value);
      } catch {
        context.addIssue({ code: 'custom', message: 'must be a JSON array of strings' });
        return z.NEVER;
      }

      if (
        !Array.isArray(parsed) ||
        parsed.length === 0 ||
        !parsed.every((argument) => typeof argument === 'string')
      ) {
        context.addIssue({ code: 'custom', message: 'must be a JSON array of strings' });
        return z.NEVER;
      }
      return parsed;
    })
    .optional(),
});

export interface RuntimeEnvironment {
  readonly nodeEnv: 'development' | 'test' | 'production';
  readonly port: number;
  readonly logLevel: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';
  readonly databaseUrl?: string;
  readonly demoDatabaseUrl?: string;
  readonly jwtSecret?: string;
  readonly demoMcpPrefix?: string;
  readonly demoMcpCommand?: string;
  readonly demoMcpArgs?: readonly string[];
}

export function loadEnvironment(
  source: Readonly<Record<string, string | undefined>> = process.env,
  defaultPort = 3000,
): RuntimeEnvironment {
  const parsed = EnvironmentSchema.safeParse(source);

  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid AgentGate environment: ${details}`);
  }

  const {
    AG_DATABASE_URL,
    AG_DEMO_DATABASE_URL,
    AG_DEMO_MCP_ARGS,
    AG_DEMO_MCP_COMMAND,
    AG_DEMO_MCP_PREFIX,
    AG_LOG_LEVEL,
    AG_JWT_SECRET,
    AG_NODE_ENV,
    AG_PORT,
  } = parsed.data;
  return {
    nodeEnv: AG_NODE_ENV ?? 'development',
    port: AG_PORT ?? defaultPort,
    logLevel: AG_LOG_LEVEL ?? 'info',
    ...(AG_DATABASE_URL === undefined ? {} : { databaseUrl: AG_DATABASE_URL }),
    ...(AG_DEMO_DATABASE_URL === undefined ? {} : { demoDatabaseUrl: AG_DEMO_DATABASE_URL }),
    ...(AG_JWT_SECRET === undefined ? {} : { jwtSecret: AG_JWT_SECRET }),
    ...(AG_DEMO_MCP_PREFIX === undefined ? {} : { demoMcpPrefix: AG_DEMO_MCP_PREFIX }),
    ...(AG_DEMO_MCP_COMMAND === undefined ? {} : { demoMcpCommand: AG_DEMO_MCP_COMMAND }),
    ...(AG_DEMO_MCP_ARGS === undefined ? {} : { demoMcpArgs: AG_DEMO_MCP_ARGS }),
  };
}
