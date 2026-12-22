import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import type { ConsoleRequest } from './console-auth.guard';

@Injectable()
export class PasswordChangedGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<ConsoleRequest>();
    if (request.consoleUser?.mustChangePassword) {
      throw new ForbiddenException('You must change your temporary password first');
    }
    return true;
  }
}
