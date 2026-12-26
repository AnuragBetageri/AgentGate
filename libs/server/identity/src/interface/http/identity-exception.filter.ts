import { ArgumentsHost, Catch, type ExceptionFilter } from '@nestjs/common';
import { IdentityError } from '../../domain/identity-errors';

const STATUS_BY_CODE: Readonly<Record<string, number>> = {
  IDENTITY_INVALID_CREDENTIALS: 401,
  IDENTITY_EMAIL_EXISTS: 409,
  IDENTITY_USER_NOT_FOUND: 404,
  IDENTITY_TOKEN_NOT_FOUND: 404,
  IDENTITY_INVALID_TOKEN_EXPIRY: 400,
  IDENTITY_PASSWORD_POLICY: 400,
  IDENTITY_PASSWORD_REUSE: 400,
  IDENTITY_SELF_DEACTIVATION: 409,
  IDENTITY_INVALID_TOKEN_NAME: 400,
  IDENTITY_BOOTSTRAP_UNAVAILABLE: 409,
  IDENTITY_LAST_ADMIN: 409,
};

interface IdentityHttpResponse {
  status(code: number): IdentityHttpResponse;
  json(body: unknown): IdentityHttpResponse;
}

@Catch(IdentityError)
export class IdentityExceptionFilter implements ExceptionFilter<IdentityError> {
  catch(exception: IdentityError, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<IdentityHttpResponse>();
    response.status(STATUS_BY_CODE[exception.code] ?? 500).json({
      statusCode: STATUS_BY_CODE[exception.code] ?? 500,
      message: exception.message,
      code: exception.code,
    });
  }
}
