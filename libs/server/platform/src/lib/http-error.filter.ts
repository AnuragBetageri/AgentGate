import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Injectable } from '@nestjs/common';
import { Logger } from 'nestjs-pino';

interface HttpResponse {
  status(code: number): this;
  json(body: { statusCode: number; message: string }): this;
}

@Catch()
@Injectable()
export class HttpErrorFilter implements ExceptionFilter {
  constructor(private readonly logger: Logger) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    this.logger.error(
      { errorType: exception instanceof Error ? exception.name : 'UnknownException' },
      'HTTP request failed',
    );
    const response = host.switchToHttp().getResponse<HttpResponse>();
    const statusCode = exception instanceof HttpException ? exception.getStatus() : 500;
    const message =
      exception instanceof HttpException && statusCode < 500
        ? exception.message
        : 'Internal server error';

    response.status(statusCode).json({ statusCode, message });
  }
}
