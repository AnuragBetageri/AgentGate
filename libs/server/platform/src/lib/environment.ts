import { z } from 'zod';

const EnvironmentSchema = z.object({
  AG_NODE_ENV: z.enum(['development', 'test', 'production']).optional(),
  AG_PORT: z.coerce.number().int().min(1).max(65535).optional(),
  AG_LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).optional(),
  AG_DATABASE_URL: z.string().url().optional(),
  AG_JWT_SECRET: z.string().min(32).optional(),
  AG_CREDENTIAL_ENCRYPTION_KEY: z
    .string()
    .regex(/^[A-Za-z0-9+/]{43}=$/, 'must be a base64-encoded 32-byte key')
    .optional(),
});

export interface RuntimeEnvironment {
  readonly nodeEnv: 'development' | 'test' | 'production';
  readonly port: number;
  readonly logLevel: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';
  readonly databaseUrl?: string;
  readonly jwtSecret?: string;
  readonly credentialEncryptionKey?: string;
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
    AG_CREDENTIAL_ENCRYPTION_KEY,
    AG_LOG_LEVEL,
    AG_JWT_SECRET,
    AG_NODE_ENV,
    AG_PORT,
  } = parsed.data;
  const nodeEnv =
    AG_NODE_ENV === 'production' || source['NODE_ENV'] === 'production'
      ? 'production'
      : (AG_NODE_ENV ?? (source['NODE_ENV'] === 'test' ? 'test' : 'development'));
  return {
    nodeEnv,
    port: AG_PORT ?? defaultPort,
    logLevel: AG_LOG_LEVEL ?? 'info',
    ...(AG_DATABASE_URL === undefined ? {} : { databaseUrl: AG_DATABASE_URL }),
    ...(AG_JWT_SECRET === undefined ? {} : { jwtSecret: AG_JWT_SECRET }),
    ...(AG_CREDENTIAL_ENCRYPTION_KEY === undefined
      ? {}
      : { credentialEncryptionKey: AG_CREDENTIAL_ENCRYPTION_KEY }),
  };
}
