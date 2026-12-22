import { randomBytes } from 'node:crypto';
import { AgentTokenSecretGenerator } from '../application/ports/identity.repository';

export class CryptoAgentTokenSecretGenerator extends AgentTokenSecretGenerator {
  generate(): string {
    return `ag_${randomBytes(32).toString('base64url')}`;
  }
}
