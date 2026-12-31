import type { AgentTokenLookupRepository, AgentTokenStatus } from './ports/identity.repository';
import { AgentTokenAuthenticator } from './agent-token-authenticator';

describe('AgentTokenAuthenticator', () => {
  const now = new Date('2026-12-22T00:00:00.000Z');

  it('looks up only a SHA-256 digest and returns the active user identity', async () => {
    const record: AgentTokenStatus = {
      tokenId: 'token-1',
      userId: 'user-1',
      userIsActive: true,
      expiresAt: new Date('2026-12-23T00:00:00.000Z'),
      revokedAt: null,
    };
    const findAgentTokenByHash = vi.fn(async () => record);
    const repository = {
      findAgentTokenByHash,
      findAgentTokensByIds: vi.fn(async () => [record]),
    } satisfies AgentTokenLookupRepository;
    const authenticator = new AgentTokenAuthenticator(repository, { now: () => now });
    const token = `ag_${'a'.repeat(43)}`;

    await expect(authenticator.authenticate(`Bearer ${token}`)).resolves.toEqual({
      agentId: 'user-1',
      tokenId: 'token-1',
    });
    expect(findAgentTokenByHash).toHaveBeenCalledWith(expect.stringMatching(/^[0-9a-f]{64}$/));
    expect(findAgentTokenByHash).not.toHaveBeenCalledWith(token);
    await expect(authenticator.activeTokenIds(['token-1'])).resolves.toEqual(new Set(['token-1']));
  });

  it.each<{ name: string; record: AgentTokenStatus }>([
    {
      name: 'expired token',
      record: {
        tokenId: 'token-1',
        userId: 'user-1',
        userIsActive: true,
        expiresAt: new Date('2026-12-21T23:59:59.999Z'),
        revokedAt: null,
      },
    },
    {
      name: 'revoked token',
      record: {
        tokenId: 'token-1',
        userId: 'user-1',
        userIsActive: true,
        expiresAt: new Date('2026-12-23T00:00:00.000Z'),
        revokedAt: new Date('2026-12-21T00:00:00.000Z'),
      },
    },
    {
      name: 'inactive user',
      record: {
        tokenId: 'token-1',
        userId: 'user-1',
        userIsActive: false,
        expiresAt: new Date('2026-12-23T00:00:00.000Z'),
        revokedAt: null,
      },
    },
  ])('rejects an $name', async ({ record }) => {
    const repository = {
      findAgentTokenByHash: vi.fn(async () => record),
      findAgentTokensByIds: vi.fn(async () => [record]),
    } satisfies AgentTokenLookupRepository;
    const authenticator = new AgentTokenAuthenticator(repository, { now: () => now });

    await expect(
      authenticator.authenticate(`Bearer ag_${'v'.repeat(43)}`),
    ).resolves.toBeUndefined();
    await expect(authenticator.activeTokenIds(['token-1'])).resolves.toEqual(new Set());
  });

  it('does not query storage for missing or malformed bearer credentials', async () => {
    const findAgentTokenByHash = vi.fn(async () => undefined);
    const authenticator = new AgentTokenAuthenticator(
      {
        findAgentTokenByHash,
        findAgentTokensByIds: vi.fn(async () => []),
      } satisfies AgentTokenLookupRepository,
      { now: () => now },
    );

    await expect(authenticator.authenticate(undefined)).resolves.toBeUndefined();
    await expect(authenticator.authenticate('Basic token')).resolves.toBeUndefined();
    await expect(authenticator.authenticate('Bearer ag_too-short')).resolves.toBeUndefined();
    expect(findAgentTokenByHash).not.toHaveBeenCalled();
  });
});
