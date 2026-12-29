import { createHash } from 'node:crypto';
import type { Clock } from '@agentgate/shared-util';
import type { AgentTokenLookupRepository, AgentTokenStatus } from './ports/identity.repository';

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
    if (!tokenRecord || !this.isUsable(tokenRecord)) {
      return undefined;
    }

    return { agentId: tokenRecord.userId, tokenId: tokenRecord.tokenId };
  }

  async activeTokenIds(tokenIds: readonly string[]): Promise<ReadonlySet<string>> {
    const records = await this.repository.findAgentTokensByIds(tokenIds);
    return new Set(
      records.filter((record) => this.isUsable(record)).map((record) => record.tokenId),
    );
  }

  private isUsable(record: AgentTokenStatus): boolean {
    return (
      record.userIsActive &&
      record.revokedAt === null &&
      record.expiresAt.getTime() > this.clock.now().getTime()
    );
  }
}

export function hashAgentToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}
