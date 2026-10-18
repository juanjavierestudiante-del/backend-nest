import { Controller, Get, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { RolUsuario } from '@prisma/client';
import request from 'supertest';
import { configureApp } from '../src/app.setup.js';
import { Roles } from '../src/common/decorators/roles.decorator.js';

/**
 * HTTP e2e for the auth module. Boots the real AppModule and applies
 * configureApp, so it exercises the exact same setup as production.
 *
 *   TEST_DATABASE_URL="postgresql://…@…-pooler.…/neondb?sslmode=require" \
 *     pnpm test:e2e
 *
 * Without TEST_DATABASE_URL the suite is skipped. Never point it at
 * production: it writes a user. Use a disposable branch.
 */
const TEST_URL = process.env.TEST_DATABASE_URL;
const describeDb = TEST_URL ? describe : describe.skip;

@Controller('__test')
class AdminProbeController {
  @Roles(RolUsuario.ADMIN)
  @Get('admin')
  admin(): { ok: boolean } {
    return { ok: true };
  }
}

describeDb('Auth HTTP (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let token = '';

  const sufijo = Math.floor(Math.random() * 1e8)
    .toString()
    .padStart(8, '0');
  const email = `auth-e2e-${Date.now()}-${sufijo}@example.com`;
  const telefono = `7${Math.floor(Math.random() * 1e7)
    .toString()
    .padStart(7, '0')}`;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_URL as string;
    process.env.DIRECT_URL = TEST_URL as string;
    process.env.NODE_ENV = 'test';
    process.env.FRONTEND_URL = process.env.FRONTEND_URL ?? 'http://localhost:5173';
    process.env.JWT_SECRET = process.env.JWT_SECRET ?? 'e2e-secret';

    const { AppModule } = await import('../src/app.module.js');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [AdminProbeController],
    }).compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    http = request(app.getHttpServer());
  });

  afterAll(async () => {
    await app?.close();
  });

  it('registers a CLIENTE user and hides the password', async () => {
    const res = await http.post('/auth/register').send({
      nombre: 'E2E',
      apellido: 'Auth',
      email,
      telefono,
      password: 'Password1',
    });
    expect(res.status).toBe(201);
    expect(res.body.usuario.rol).toBe(RolUsuario.CLIENTE);
    expect(res.body.usuario.email).toBe(email);
    expect(res.body.usuario).not.toHaveProperty('password');
    expect(res.body.accessToken).toEqual(expect.any(String));
  });

  it('rejects an extra "rol" field (forbidNonWhitelisted)', async () => {
    const res = await http.post('/auth/register').send({
      nombre: 'E2E',
      email: `other-${email}`,
      telefono: '70012399',
      password: 'Password1',
      rol: 'ADMIN',
    });
    expect(res.status).toBe(400);
  });

  it('logs in and returns a token', async () => {
    const res = await http.post('/auth/login').send({ email, password: 'Password1' });
    expect(res.status).toBe(200);
    expect(res.body.usuario.rol).toBe(RolUsuario.CLIENTE);
    token = res.body.accessToken as string;
    expect(token.length).toBeGreaterThan(0);
  });

  it('rejects a bad password', async () => {
    const res = await http.post('/auth/login').send({ email, password: 'WrongPass1' });
    expect(res.status).toBe(401);
  });

  it('rejects GET /auth/me without a token', async () => {
    const res = await http.get('/auth/me');
    expect(res.status).toBe(401);
  });

  it('returns the current user with a token', async () => {
    const res = await http.get('/auth/me').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.email).toBe(email);
    expect(res.body).not.toHaveProperty('password');
  });

  it('rejects a CLIENTE on an ADMIN-only route (403)', async () => {
    const res = await http.get('/__test/admin').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
  });

  it('rejects an anonymous request on an ADMIN-only route (401)', async () => {
    const res = await http.get('/__test/admin');
    expect(res.status).toBe(401);
  });
});
