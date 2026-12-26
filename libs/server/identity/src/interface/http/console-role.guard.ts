import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { ConsoleRole } from '../../domain/console-role';
import type { ConsoleRequest } from './console-auth.guard';

const REQUIRED_CONSOLE_ROLES = 'agentgate:required-console-roles';

export const RequireConsoleRoles = (...roles: ConsoleRole[]) =>
  SetMetadata(REQUIRED_CONSOLE_ROLES, roles);

@Injectable()
export class ConsoleRoleGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<ConsoleRole[]>(REQUIRED_CONSOLE_ROLES, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!requiredRoles?.length) {
      return true;
    }

    const request = context.switchToHttp().getRequest<ConsoleRequest>();
    if (!request.consoleUser || !requiredRoles.includes(request.consoleUser.consoleRole)) {
      throw new ForbiddenException('Insufficient console role');
    }
    return true;
  }
}
