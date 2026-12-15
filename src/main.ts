import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module.js';
import { configureApp } from './app.setup.js';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  app.useLogger(app.get(Logger));

  // Render sends SIGTERM on deploy/restart; this runs PrismaService.onModuleDestroy.
  app.enableShutdownHooks();

  configureApp(app);

  const config = app.get(ConfigService);
  const port = Number(config.get<string | number>('PORT') ?? 3000) || 3000;
  const env = config.get<string>('NODE_ENV', 'development');

  if (env !== 'production') {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('Trinity Party API').setVersion('1.0').addBearerAuth().build(),
    );
    SwaggerModule.setup('docs', app, document);
  }

  const instanceId = randomUUID();
  app.get(Logger).log({ instanceId }, 'Bootstrap complete');

  // Explicit host: Render requires the service to bind to 0.0.0.0. Locally we
  // default to loopback so the personal importer is not exposed to the LAN.
  const host =
    config.get<string>('BIND_HOST') ?? (env === 'production' ? '0.0.0.0' : '127.0.0.1');
  await app.listen(port, host);
  app.get(Logger).log(`Listening on ${host}:${port}`);
}

void bootstrap().catch((error: unknown) => {
  // Pino may not be wired yet if configuration or the database bootstrap failed.
  console.error('Fatal error during bootstrap', error);
  process.exit(1);
});
