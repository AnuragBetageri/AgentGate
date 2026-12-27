import { LoggerModule } from 'nestjs-pino';
import { APP_FILTER } from '@nestjs/core';
import { Module } from '@nestjs/common';
import { HealthController } from './health.controller';
import { HttpErrorFilter } from './http-error.filter';

@Module({
  imports: [
    LoggerModule.forRoot({
      pinoHttp: {
        level: process.env['AG_LOG_LEVEL'] ?? 'info',
        redact: {
          paths: ['req.headers.authorization', '*.password', '*.secret', '*.token', '*.credential'],
          censor: '[Redacted]',
        },
      },
    }),
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_FILTER, useClass: HttpErrorFilter }],
  exports: [LoggerModule],
})
export class PlatformModule {}
