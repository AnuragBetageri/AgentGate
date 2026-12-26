import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from './app.module';
import { configureApp } from './configure-app';

describe('AppModule', () => {
  let app: INestApplication;
  let baseUrl: string;

  beforeAll(async () => {
    vi.stubEnv('AG_DATABASE_URL', 'postgresql://agentgate:agentgate_dev@localhost:5432/agentgate');
    vi.stubEnv(
      'AG_DEMO_DATABASE_URL',
      'postgresql://demo_reader:demo_reader_dev@localhost:5432/agentgate_demo',
    );
    vi.stubEnv('AG_JWT_SECRET', 'unit-test-jwt-secret-with-at-least-thirty-two-characters');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.listen(0);
    baseUrl = await app.getUrl();
  });

  afterAll(async () => {
    await app.close();
    vi.unstubAllEnvs();
  });

  it('serves the platform health check', async () => {
    const response = await fetch(`${baseUrl}/healthz`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok' });
  });

  it('exposes no routes beyond those contributed by feature modules', async () => {
    const response = await fetch(baseUrl);

    expect(response.status).toBe(404);
  });

  it('rejects unauthenticated MCP requests', async () => {
    const response = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    });

    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toBe('Bearer');
  });

  it.each(['GET', 'DELETE'])('rejects %s on the stateless MCP route', async (method) => {
    const response = await fetch(`${baseUrl}/mcp`, { method });

    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('POST');
  });
});
