import type { Clock } from '@agentgate/shared-util';
import {
  AgentTokenNotFoundError,
  InvalidAgentTokenNameError,
  InvalidTokenExpiryError,
} from '../domain/identity-errors';
import { hashAgentToken } from './agent-token-authenticator';
import {
  AgentTokenRepository,
  AgentTokenSecretGenerator,
  type AgentTokenRecord,
} from './ports/identity.repository';

export interface CreatedAgentToken {
  readonly token: string;
  readonly record: AgentTokenRecord;
}

export class AgentTokenService {
  constructor(
    private readonly tokens: AgentTokenRepository,
    private readonly tokenGenerator: AgentTokenSecretGenerator,
    private readonly clock: Clock,
  ) {}

  async createAgentToken(
    userId: string,
    name: string,
    expiresAt: Date,
  ): Promise<CreatedAgentToken> {
    const normalizedName = name.trim();
    if (normalizedName.length < 1 || normalizedName.length > 100) {
      throw new InvalidAgentTokenNameError();
    }
    if (expiresAt.getTime() <= this.clock.now().getTime()) {
      throw new InvalidTokenExpiryError();
    }
    const token = this.tokenGenerator.generate();
    const record = await this.tokens.createAgentToken({
      userId,
      name: normalizedName,
      tokenHash: hashAgentToken(token),
      expiresAt,
    });
    return { token, record };
  }

  listAgentTokens(userId: string): Promise<AgentTokenRecord[]> {
    return this.tokens.listAgentTokens(userId);
  }

  async revokeAgentToken(tokenId: string, userId: string): Promise<void> {
    if (!(await this.tokens.revokeAgentToken(tokenId, userId))) {
      throw new AgentTokenNotFoundError();
    }
  }
}
