import { loadEnvironment } from './environment';

describe('loadEnvironment', () => {
  it('uses the supplied port and safe defaults when optional values are absent', () => {
    expect(loadEnvironment({}, 3001)).toEqual({
      nodeEnv: 'development',
      port: 3001,
      logLevel: 'info',
    });
  });

  it('rejects invalid ports with a configuration error', () => {
    expect(() => loadEnvironment({ AG_PORT: '70000' })).toThrow('Invalid AgentGate environment');
  });

  it('accepts a JWT secret and parses configured upstream command arguments', () => {
    expect(
      loadEnvironment({
        AG_JWT_SECRET: 'a-local-jwt-secret-with-at-least-thirty-two-characters',
        AG_DEMO_MCP_ARGS: '["--import","tsx","apps/demo-mcp-postgres/src/main.ts"]',
      }),
    ).toMatchObject({
      jwtSecret: 'a-local-jwt-secret-with-at-least-thirty-two-characters',
      demoMcpArgs: ['--import', 'tsx', 'apps/demo-mcp-postgres/src/main.ts'],
    });
  });

  it.each([
    { AG_JWT_SECRET: 'short' },
    { AG_DEMO_MCP_ARGS: 'not-json' },
    { AG_DEMO_MCP_ARGS: '[]' },
    { AG_DEMO_MCP_ARGS: '[1,2]' },
  ])('rejects invalid gateway configuration: %s', (configuration) => {
    expect(() => loadEnvironment(configuration)).toThrow('Invalid AgentGate environment');
  });
});
