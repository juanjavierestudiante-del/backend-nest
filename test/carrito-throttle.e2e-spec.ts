import { type INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { RolUsuario } from '@prisma/client';
import request from 'supertest';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

/**
 * Real rate limiting for the cart, with the REAL throttler (no override).
 * Kept apart from the other cart suites, which disable throttling so their
 * many requests never collide.
 *
 *   TEST_DATABASE_URL="postgresql://…@…-pooler.…/neondb?sslmode=require" \
 *     pnpm test:e2e
 */
const TEST_URL = process.env.TEST_DATABASE_URL;
const describeDb = TEST_URL ? describe : describe.skip;

describeDb('Carrito throttling (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let token = '';

  const ip = '198.51.100.30';
  const ipAlterna = '198.51.100.31';
  const sufijo = Math.floor(Math.random() * 1e8)
    .toString()
    .padStart(8, '0');

  beforeAll(async () => {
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

    const prisma = app.get(PrismaService);
    const cliente = await prisma.usuario.create({
      data: {
        nombre: `Throttle carrito ${sufijo}`,
        email: `throttle-carrito-${sufijo}@example.com`,
        rol: RolUsuario.CLIENTE,
      },
      select: { id_usuario: true, email: true, rol: true },
    });
    token = app.get(JwtService).sign({
      sub: cliente.id_usuario,
      email: cliente.email,
      role: cliente.rol,
    });
  });

  afterAll(async () => {
    await app?.close();
  });

  it('DELETE /carrito responde 429 al superar 10 peticiones por minuto', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 11; i += 1) {
      const res = await http
        .delete('/carrito')
        .set('Authorization', `Bearer ${token}`)
        .set('X-Forwarded-For', ip);
      statuses.push(res.status);
      if (i === 0) {
        expect(res.headers['x-ratelimit-limit']).toBe('10');
      }
      if (i === 10) {
        expect(res.headers['retry-after']).toBeDefined();
      }
    }

    expect(statuses.slice(0, 10)).toEqual(Array(10).fill(200));
    expect(statuses[10]).toBe(429);
  });

  it('el bloqueo no se hereda por otra ruta ni por otra IP', async () => {
    // GET /carrito has its own 60/min bucket for the same real IP.
    await http
      .get('/carrito')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Forwarded-For', ip)
      .expect(200);

    // A different real client IP starts with a fresh DELETE bucket.
    await http
      .delete('/carrito')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Forwarded-For', ipAlterna)
      .expect(200);
  });
});
