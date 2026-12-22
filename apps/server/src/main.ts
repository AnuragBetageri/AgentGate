import { Logger } from 'nestjs-pino';
import { NestFactory } from '@nestjs/core';
import { loadEnvironment } from '@agentgate/server-platform';
import { AppModule } from './app/app.module';
import { configureApp } from './app/configure-app';

async function bootstrap(): Promise<void> {
  const environment = loadEnvironment(process.env, 3000);
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  configureApp(app);
  app.useLogger(app.get(Logger));
  app.enableShutdownHooks();

  if (process.env['NX_READY_SIGNAL_SOCKET']) {
    const readySignal = await import('@nx/js/ready-signal');
    readySignal.emitReadySignal(app.getHttpServer());
  }

  await app.listen(environment.port);
}

void bootstrap();
