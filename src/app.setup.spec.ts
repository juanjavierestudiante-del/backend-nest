import type { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { configureApp } from './app.setup.js';
import { validateEnv } from './config/env.validation.js';

describe('configureApp', () => {
  let app: INestApplication | undefined;

  beforeAll(() => {
    process.env.DATABASE_URL = 'postgresql://u:p@ep-x-pooler.host/neondb?sslmode=require';
    process.env.DIRECT_URL = 'postgresql://u:p@ep-x.host/neondb?sslmode=require';
    process.env.JWT_SECRET = 'test-secret';
    process.env.FRONTEND_URL = 'http://localhost:5173';
    delete process.env.NODE_ENV;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('boots an app with the shared setup', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, validate: validateEnv }),
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();

    expect(app.getHttpServer()).toBeDefined();
  });
});
