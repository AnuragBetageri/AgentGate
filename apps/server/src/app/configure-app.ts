import { RequestMethod, type INestApplication } from '@nestjs/common';
import helmet from 'helmet';

export function configureApp(app: INestApplication): void {
  const isProduction =
    process.env['AG_NODE_ENV'] === 'production' || process.env['NODE_ENV'] === 'production';
  app.use(
    helmet({
      ...(isProduction ? {} : { strictTransportSecurity: false }),
    }),
  );
  app.setGlobalPrefix('api/v1', {
    exclude: [
      { path: 'healthz', method: RequestMethod.ALL },
      { path: 'mcp', method: RequestMethod.ALL },
    ],
  });
}
