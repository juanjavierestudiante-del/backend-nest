import { Controller, Get, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { EstadoGenerico, RolUsuario } from '@prisma/client';
import request from 'supertest';
import { configureApp } from '../src/app.setup.js';
import { Roles } from '../src/common/decorators/roles.decorator.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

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

function findRefreshCookie(res: request.Response): string {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const found = list.find((cookie) => cookie.startsWith('refresh_token='));
  if (!found) throw new Error('refresh_token cookie was not set');
  return found;
}

function cookiePair(rawCookie: string): string {
  return rawCookie.split(';')[0];
}

// Never blocks: this suite makes many auth calls and must not throttle itself.
// The real throttler behaviour is asserted in auth-throttle.e2e-spec.ts.
const noopThrottlerStorage = {
  increment: () =>
    Promise.resolve({ totalHits: 0, timeToExpire: 0, isBlocked: false, timeToBlockExpire: 0 }),
};

describeDb('Auth HTTP (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let prisma: PrismaService;
  let token = '';
  let expectedCookiePath = '/api/auth';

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
    // E2E defaults to the production Rewrite path; set COOKIE_PATH=/auth to test direct API calls.
    const configuredCookiePath = process.env.COOKIE_PATH?.trim() || '/api/auth';
    process.env.COOKIE_PATH = configuredCookiePath;
    expectedCookiePath = configuredCookiePath;

    const { AppModule } = await import('../src/app.module.js');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [AdminProbeController],
    })
      .overrideProvider(ThrottlerStorage)
      .useValue(noopThrottlerStorage)
      .compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    http = request(app.getHttpServer());
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('registers a CLIENTE user, creates its cart and hides the password', async () => {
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

    const carrito = await prisma.carrito.findUnique({
      where: { idUsuario: res.body.usuario.id_usuario as number },
    });
    expect(carrito).not.toBeNull();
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
    expect(res.headers['cache-control']).toBe('no-store');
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
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('returns Cache-Control: no-store on PATCH /auth/profile', async () => {
    const res = await http
      .patch('/auth/profile')
      .set('Authorization', `Bearer ${token}`)
      .send({ nombre: 'E2E Updated' });
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('rejects a CLIENTE on an ADMIN-only route (403)', async () => {
    const res = await http.get('/__test/admin').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
  });

  it('rejects an anonymous request on an ADMIN-only route (401)', async () => {
    const res = await http.get('/__test/admin');
    expect(res.status).toBe(401);
  });

  describe('refresh y logout', () => {
    const emailRefresh = `refresh-e2e-${Date.now()}@example.com`;
    const telefonoRefresh = `6${Math.floor(Math.random() * 1e7)
      .toString()
      .padStart(7, '0')}`;
    let rawCookie = '';
    let cookie = '';
    let refreshUserId = 0;

    beforeAll(async () => {
      const registered = await http.post('/auth/register').send({
        nombre: 'E2E',
        apellido: 'Refresh',
        email: emailRefresh,
        telefono: telefonoRefresh,
        password: 'Password1',
      });
      refreshUserId = registered.body.usuario.id_usuario as number;
      const res = await http
        .post('/auth/login')
        .send({ email: emailRefresh, password: 'Password1' });
      rawCookie = findRefreshCookie(res);
      cookie = cookiePair(rawCookie);
    });

    it(`sets the refresh cookie with Path=${expectedCookiePath}, HttpOnly and without Domain`, () => {
      expect(rawCookie).toContain('HttpOnly');
      expect(rawCookie).toContain(`Path=${expectedCookiePath}`);
      expect(rawCookie.toLowerCase()).not.toContain('domain=');
      expect(cookie).toMatch(/^refresh_token=\d+\.[\w-]+$/);
    });

    it('rotates the cookie on refresh and never returns refresh material', async () => {
      const res = await http.post('/auth/refresh').set('Cookie', cookie);
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      const rotated = findRefreshCookie(res);
      expect(rotated).toContain(`Path=${expectedCookiePath}`);
      expect(res.body.accessToken).toEqual(expect.any(String));
      expect(res.body).not.toHaveProperty('refreshToken');
      expect(res.body).not.toHaveProperty('tokenHash');
      expect(cookiePair(rotated)).not.toBe(cookie);
    });

    it('rejects the rotated (old) cookie afterwards', async () => {
      const res = await http.post('/auth/refresh').set('Cookie', cookie);
      expect(res.status).toBe(401);
    });

    it('rejects refresh without a cookie and clears it', async () => {
      const res = await http.post('/auth/refresh');
      expect(res.status).toBe(401);
      expect(res.headers['cache-control']).toBe('no-store');
      const cleared = findRefreshCookie(res);
      expect(cleared).toContain(`Path=${expectedCookiePath}`);
      expect(cookiePair(cleared)).toBe('refresh_token=');
    });

    it('lets only one of two simultaneous refreshes win', async () => {
      // Concurrency is timing-sensitive: retry up to 3 times with distinct tokens.
      let winner: request.Response | null = null;
      let loser: request.Response | null = null;

      for (let attempt = 1; attempt <= 3 && winner === null; attempt += 1) {
        const login = await http
          .post('/auth/login')
          .send({ email: emailRefresh, password: 'Password1' });
        const racing = cookiePair(findRefreshCookie(login));

        const [a, b] = await Promise.all([
          http.post('/auth/refresh').set('Cookie', racing),
          http.post('/auth/refresh').set('Cookie', racing),
        ]);

        if ([a.status, b.status].sort().join(',') === '200,401') {
          winner = a.status === 200 ? a : b;
          loser = a.status === 401 ? a : b;
        }
      }

      expect(winner).not.toBeNull();
      expect(loser).not.toBeNull();
      if (!winner) return;

      const rotated = cookiePair(findRefreshCookie(winner));
      const again = await http.post('/auth/refresh').set('Cookie', rotated);
      expect(again.status).toBe(200);

      // The loser must not have wiped the family: the winner's token is still active.
      const active = await prisma.refreshToken.count({
        where: { idUsuario: refreshUserId, revokedAt: null },
      });
      expect(active).toBeGreaterThan(0);
    });

    it('returns 403 when the Origin header is foreign', async () => {
      const res = await http
        .post('/auth/refresh')
        .set('Cookie', cookie)
        .set('Origin', 'http://evil.example');
      expect(res.status).toBe(403);
    });

    it('logout is idempotent, returns 204 and always clears the cookie', async () => {
      const first = await http.post('/auth/logout').set('Cookie', cookie);
      expect(first.status).toBe(204);
      expect(first.headers['cache-control']).toBe('no-store');
      const cleared = findRefreshCookie(first);
      expect(cleared).toContain(`Path=${expectedCookiePath}`);
      expect(cookiePair(cleared)).toBe('refresh_token=');

      const second = await http.post('/auth/logout').set('Cookie', cookie);
      expect(second.status).toBe(204);
      expect(second.headers['cache-control']).toBe('no-store');
    });

    it('rejects logout from a foreign Origin (403)', async () => {
      const res = await http.post('/auth/logout').set('Origin', 'http://evil.example');
      expect(res.status).toBe(403);
    });

    it('revokes every token of the family when a rotated token is reused (DB-verified)', async () => {
      const login = await http
        .post('/auth/login')
        .send({ email: emailRefresh, password: 'Password1' });
      const reused = cookiePair(findRefreshCookie(login));
      const reusedId = Number(reused.split('=')[1].split('.')[0]);

      // Rotate it once: the token is now revoked and a sibling becomes active.
      const rotated = await http.post('/auth/refresh').set('Cookie', reused);
      expect(rotated.status).toBe(200);

      // Backdate revokedAt beyond the grace window so reuse is treated as theft.
      await prisma.refreshToken.update({
        where: { id: reusedId },
        data: { revokedAt: new Date(Date.now() - 60_000) },
      });
      const activeBefore = await prisma.refreshToken.count({
        where: { idUsuario: refreshUserId, revokedAt: null },
      });
      expect(activeBefore).toBeGreaterThan(0);

      const reuse = await http.post('/auth/refresh').set('Cookie', reused);
      expect(reuse.status).toBe(401);
      expect(cookiePair(findRefreshCookie(reuse))).toBe('refresh_token=');

      const activeAfter = await prisma.refreshToken.count({
        where: { idUsuario: refreshUserId, revokedAt: null },
      });
      expect(activeAfter).toBe(0);
    });

    it('rejects refresh, clears the cookie and revokes the family when the user is Inactivo (DB-verified)', async () => {
      const login = await http
        .post('/auth/login')
        .send({ email: emailRefresh, password: 'Password1' });
      const valid = cookiePair(findRefreshCookie(login));

      await prisma.usuario.update({
        where: { id_usuario: refreshUserId },
        data: { estado: EstadoGenerico.Inactivo },
      });
      try {
        const before = await prisma.refreshToken.count({
          where: { idUsuario: refreshUserId, revokedAt: null },
        });
        expect(before).toBeGreaterThan(0);

        const res = await http.post('/auth/refresh').set('Cookie', valid);
        expect(res.status).toBe(401);
        expect(cookiePair(findRefreshCookie(res))).toBe('refresh_token=');

        const after = await prisma.refreshToken.count({
          where: { idUsuario: refreshUserId, revokedAt: null },
        });
        expect(after).toBe(0);
      } finally {
        await prisma.usuario.update({
          where: { id_usuario: refreshUserId },
          data: { estado: EstadoGenerico.Activo },
        });
      }
    });
  });
});
