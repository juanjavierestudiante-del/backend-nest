import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { configureApp } from '../src/app.setup.js';

/**
 * Rate limiting e2e with the REAL throttler (no override). Kept apart from
 * auth.e2e-spec.ts, which disables throttling so its many calls never collide.
 *
 *   TEST_DATABASE_URL="postgresql://…@…-pooler.…/neondb?sslmode=require" \
 *     pnpm test:e2e
 */
const TEST_URL = process.env.TEST_DATABASE_URL;
const describeDb = TEST_URL ? describe : describe.skip;

describeDb('Auth throttling (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let limitePrevio: string | undefined;

  const email = `throttle-e2e-${Date.now()}@example.com`;
  const telefono = `5${Math.floor(Math.random() * 1e7)
    .toString()
    .padStart(7, '0')}`;

  beforeAll(async () => {
    // Pin the documented default so a local .env (e.g. AUTH_THROTTLE_LIMIT=100)
    // cannot change what this suite asserts.
    limitePrevio = process.env.AUTH_THROTTLE_LIMIT;
    process.env.AUTH_THROTTLE_LIMIT = '10';
    process.env.DATABASE_URL = TEST_URL as string;
    process.env.DIRECT_URL = TEST_URL as string;
    process.env.NODE_ENV = 'test';
    process.env.FRONTEND_URL = process.env.FRONTEND_URL ?? 'http://localhost:5173';
    process.env.JWT_SECRET = process.env.JWT_SECRET ?? 'e2e-secret';
    process.env.TRUST_PROXY = process.env.TRUST_PROXY ?? '1';

    const { AppModule } = await import('../src/app.module.js');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    http = request(app.getHttpServer());

    await http
      .post('/auth/register')
      .send({ nombre: 'Throttle', email, telefono, password: 'Password1' });
  });

  afterAll(async () => {
    await app?.close();
    if (limitePrevio === undefined) delete process.env.AUTH_THROTTLE_LIMIT;
    else process.env.AUTH_THROTTLE_LIMIT = limitePrevio;
  });

  it('returns 429 on login once the per-route limit (10 / 15min) is exceeded', async () => {
    const ip = '198.51.100.10';
    const statuses: number[] = [];
    for (let i = 0; i < 11; i += 1) {
      const res = await http
        .post('/auth/login')
        .set('X-Forwarded-For', ip)
        .send({ email, password: 'Password1' });
      statuses.push(res.status);
    }

    expect(statuses.slice(0, 10)).toEqual(Array(10).fill(200));
    expect(statuses[10]).toBe(429);
  });

  it('uses the real client IP from X-Forwarded-For (trust proxy) instead of the proxy IP', async () => {
    // A different real IP must not inherit the exhausted bucket of the first one.
    // If trust proxy were off, every request would share 127.0.0.1 and this would be 429.
    const res = await http
      .post('/auth/login')
      .set('X-Forwarded-For', '198.51.100.99')
      .send({ email, password: 'Password1' });
    expect(res.status).toBe(200);
  });
});
