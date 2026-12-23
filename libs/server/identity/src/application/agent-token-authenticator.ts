import { createHash } from 'node:crypto';
import type { Clock } from '@agentgate/shared-util';
import type { AgentTokenLookupRepository } from './ports/identity.repository';

export interface AuthenticatedAgent {
  readonly agentId: string;
  readonly tokenId: string;
}

export class AgentTokenAuthenticator {
  constructor(
    private readonly repository: AgentTokenLookupRepository,
    private readonly clock: Clock,
  ) {}

  async authenticate(authorization: string | undefined): Promise<AuthenticatedAgent | undefined> {
    const match = /^Bearer\s+(ag_[A-Za-z0-9_-]{43})$/i.exec(authorization ?? '');
    const token = match?.[1];
    if (!token) {
      return undefined;
    }

    const tokenRecord = await this.repository.findAgentTokenByHash(hashAgentToken(token));
    if (
      !tokenRecord ||
      !tokenRecord.userIsActive ||
      tokenRecord.revokedAt !== null ||
      tokenRecord.expiresAt.getTime() <= this.clock.now().getTime()
    ) {
      return undefined;
    }

    return { agentId: tokenRecord.userId, tokenId: tokenRecord.tokenId };
  }
}

export function hashAgentToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}
