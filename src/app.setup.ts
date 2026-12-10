import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';

/**
 * Applies the shared runtime configuration (validation pipe, security headers,
 * cookie parsing, CORS and proxy trust) so that production and the e2e tests
 * boot the exact same application.
 */
export function configureApp(app: INestApplication): void {
  const config = app.get(ConfigService);

  const frontendUrl = config.get<string>('FRONTEND_URL');
  if (!frontendUrl) throw new Error('FRONTEND_URL is not set');

  app.use(helmet());
  app.use(cookieParser());

  // Exact origin only: credentials + a wildcard would be rejected by browsers.
  app.enableCors({
    origin: frontendUrl,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type'],
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  // Render (and other PaaS) put a proxy in front of the app; the rate limiter
  // needs the real client IP, so the trust setting is configurable per env.
  const trustProxy = Number(config.get<string | number>('TRUST_PROXY', 1));
  app.getHttpAdapter().getInstance().set('trust proxy', Number.isNaN(trustProxy) ? 1 : trustProxy);
}
