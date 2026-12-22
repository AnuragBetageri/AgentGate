import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import { ConsoleJwtService } from '../../infrastructure/console-jwt.service';
import {
  IdentityRepository,
  type SessionPrincipal,
} from '../../application/ports/identity.repository';
import { SystemIdentityPrimitives } from '../../infrastructure/system-identity-primitives';

export interface ConsoleRequest extends IncomingMessage {
  consoleUser?: SessionPrincipal;
}

@Injectable()
export class ConsoleAuthGuard implements CanActivate {
  constructor(
    @Inject(ConsoleJwtService) private readonly jwt: ConsoleJwtService,
    @Inject(IdentityRepository) private readonly repository: IdentityRepository,
    @Inject(SystemIdentityPrimitives) private readonly clock: SystemIdentityPrimitives,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<ConsoleRequest>();
    const authorization = request.headers.authorization;
    const match = /^Bearer\s+([^\s]+)$/i.exec(authorization ?? '');
    const claims = match?.[1] ? await this.jwt.verify(match[1], this.clock.now()) : undefined;
    if (!claims) {
      throw new UnauthorizedException('Unauthorized');
    }

    const principal = await this.repository.findSessionPrincipal(claims.sessionId);
    const now = this.clock.now();
    if (
      !principal ||
      principal.id !== claims.userId ||
      !principal.isActive ||
      principal.sessionRevokedAt !== null ||
      principal.sessionExpiresAt.getTime() <= now.getTime()
    ) {
      throw new UnauthorizedException('Unauthorized');
    }

    request.consoleUser = principal;
    return true;
  }
}
