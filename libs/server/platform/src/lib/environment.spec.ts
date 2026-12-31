import { loadEnvironment } from './environment';

describe('loadEnvironment', () => {
  it('uses the supplied port and safe defaults when optional values are absent', () => {
    expect(loadEnvironment({}, 3001)).toEqual({
      nodeEnv: 'development',
      port: 3001,
      logLevel: 'info',
    });
  });

  it('recognizes production from either environment variable', () => {
    expect(loadEnvironment({ NODE_ENV: 'production' }).nodeEnv).toBe('production');
    expect(loadEnvironment({ AG_NODE_ENV: 'development', NODE_ENV: 'production' }).nodeEnv).toBe(
      'production',
    );
  });

  it('rejects invalid ports with a configuration error', () => {
    expect(() => loadEnvironment({ AG_PORT: '70000' })).toThrow('Invalid AgentGate environment');
  });

  it('accepts a JWT secret', () => {
    expect(
      loadEnvironment({
        AG_JWT_SECRET: 'a-local-jwt-secret-with-at-least-thirty-two-characters',
      }),
    ).toMatchObject({
      jwtSecret: 'a-local-jwt-secret-with-at-least-thirty-two-characters',
    });
  });

  it('accepts a base64-encoded AES-256 credential key', () => {
    const credentialEncryptionKey = Buffer.alloc(32, 19).toString('base64');
    expect(
      loadEnvironment({ AG_CREDENTIAL_ENCRYPTION_KEY: credentialEncryptionKey }),
    ).toMatchObject({
      credentialEncryptionKey,
    });
  });

  it.each([{ AG_JWT_SECRET: 'short' }, { AG_CREDENTIAL_ENCRYPTION_KEY: 'too-short' }])(
    'rejects invalid gateway configuration: %s',
    (configuration) => {
      expect(() => loadEnvironment(configuration)).toThrow('Invalid AgentGate environment');
    },
  );
});
