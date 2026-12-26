import { errors, jwtVerify, SignJWT } from 'jose';
import {
  ConsoleTokenService,
  type ConsoleJwtClaims,
} from '../application/ports/identity.repository';

export type { ConsoleJwtClaims } from '../application/ports/identity.repository';

const ISSUER = 'agentgate';
const AUDIENCE = 'agentgate-console';

export class ConsoleJwtService extends ConsoleTokenService {
  private readonly key: Uint8Array;

  constructor(secret: string) {
    super();
    if (Buffer.byteLength(secret, 'utf8') < 32) {
      throw new Error('AG_JWT_SECRET must contain at least 32 bytes');
    }
    this.key = new TextEncoder().encode(secret);
  }

  sign(userId: string, sessionId: string, issuedAt: Date, expiresAt: Date): Promise<string> {
    return new SignJWT({})
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setSubject(userId)
      .setJti(sessionId)
      .setIssuedAt(Math.floor(issuedAt.getTime() / 1000))
      .setExpirationTime(Math.floor(expiresAt.getTime() / 1000))
      .sign(this.key);
  }

  async verify(token: string, now: Date): Promise<ConsoleJwtClaims | undefined> {
    try {
      const { payload } = await jwtVerify(token, this.key, {
        issuer: ISSUER,
        audience: AUDIENCE,
        algorithms: ['HS256'],
        currentDate: now,
      });
      if (typeof payload.sub !== 'string' || typeof payload.jti !== 'string') {
        return undefined;
      }
      if (typeof payload.exp !== 'number') {
        return undefined;
      }
      return {
        userId: payload.sub,
        sessionId: payload.jti,
        expiresAt: new Date(payload.exp * 1000),
      };
    } catch (error) {
      if (error instanceof errors.JOSEError) {
        return undefined;
      }
      throw error;
    }
  }
}
