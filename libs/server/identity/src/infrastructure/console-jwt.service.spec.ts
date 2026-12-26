import { ConsoleJwtService } from './console-jwt.service';

describe('ConsoleJwtService', () => {
  const service = new ConsoleJwtService('test-signing-secret-that-is-at-least-32-bytes');
  const issuedAt = new Date('2026-12-22T00:00:00.000Z');
  const expiresAt = new Date('2026-12-22T01:00:00.000Z');

  it('signs and verifies a one-hour console session token', async () => {
    const token = await service.sign('user-1', 'session-1', issuedAt, expiresAt);

    await expect(service.verify(token, issuedAt)).resolves.toEqual({
      userId: 'user-1',
      sessionId: 'session-1',
      expiresAt,
    });
  });

  it('rejects expired, malformed and tampered tokens', async () => {
    const token = await service.sign('user-1', 'session-1', issuedAt, expiresAt);

    await expect(
      service.verify(token, new Date('2026-12-22T01:00:01.000Z')),
    ).resolves.toBeUndefined();
    await expect(service.verify('not-a-jwt', issuedAt)).resolves.toBeUndefined();
    await expect(service.verify(`${token}tampered`, issuedAt)).resolves.toBeUndefined();
  });
});
