import { type INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { RolUsuario } from '@prisma/client';
import request from 'supertest';
import { configureApp } from '../src/app.setup.js';

/**
 * One suite for the whole cart surface: every one of the six routes must be
 * 401 without a token and 403 for ADMIN/EMPLEADO, while CLIENTE is allowed.
 *
 *   TEST_DATABASE_URL="postgresql://…@…-pooler.…/neondb?sslmode=require" \
 *     pnpm test:e2e
 */
const TEST_URL = process.env.TEST_DATABASE_URL;
const describeDb = TEST_URL ? describe : describe.skip;

const noopThrottlerStorage = {
  increment: () =>
    Promise.resolve({ totalHits: 0, timeToExpire: 0, isBlocked: false, timeToBlockExpire: 0 }),
};

type Peticion = ReturnType<ReturnType<typeof request>['get']>;

interface RutaCarrito {
  nombre: string;
  enviar: (headers: Record<string, string>) => Peticion;
}

describeDb('Carrito — matriz 401/403 de las 6 rutas (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let jwt: JwtService;

  let tokenCliente = '';
  let tokenAdmin = '';
  let tokenEmpleado = '';

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_URL as string;
    process.env.DIRECT_URL = TEST_URL as string;
    process.env.NODE_ENV = 'test';
    process.env.FRONTEND_URL = process.env.FRONTEND_URL ?? 'http://localhost:5173';
    process.env.JWT_SECRET = process.env.JWT_SECRET ?? 'e2e-secret';

    const { AppModule } = await import('../src/app.module.js');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ThrottlerStorage)
      .useValue(noopThrottlerStorage)
      .compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    http = request(app.getHttpServer());
    jwt = app.get(JwtService);

    // The JWT strategy returns the payload as-is, so no user rows are needed
    // to exercise the auth and role guards.
    tokenCliente = jwt.sign({ sub: 1, email: 'cliente@example.com', role: RolUsuario.CLIENTE });
    tokenAdmin = jwt.sign({ sub: 2, email: 'admin@example.com', role: RolUsuario.ADMIN });
    tokenEmpleado = jwt.sign({ sub: 3, email: 'empleado@example.com', role: RolUsuario.EMPLEADO });
  });

  afterAll(async () => {
    await app?.close();
  });

  it('401 sin token y 403 para ADMIN/EMPLEADO en las 6 rutas', async () => {
    const rutas: RutaCarrito[] = [
      { nombre: 'GET /carrito', enviar: (h) => http.get('/carrito').set(h) },
      { nombre: 'GET /carrito/count', enviar: (h) => http.get('/carrito/count').set(h) },
      {
        nombre: 'POST /carrito/items',
        enviar: (h) =>
          http
            .post('/carrito/items')
            .set(h)
            .send({ idVariante: 1, idPresentacion: 1, cantidad: 1 }),
      },
      {
        nombre: 'PATCH /carrito/items/:idDetalle',
        enviar: (h) => http.patch('/carrito/items/1').set(h).send({ cantidad: 1 }),
      },
      {
        nombre: 'DELETE /carrito/items/:idDetalle',
        enviar: (h) => http.delete('/carrito/items/1').set(h),
      },
      { nombre: 'DELETE /carrito', enviar: (h) => http.delete('/carrito').set(h) },
    ];

    expect(rutas).toHaveLength(6);

    for (const ruta of rutas) {
      await ruta.enviar({}).expect(401);
      for (const token of [tokenAdmin, tokenEmpleado]) {
        await ruta.enviar({ Authorization: `Bearer ${token}` }).expect(403);
      }
    }
  });

  it('CLIENTE sí pasa el guard de roles (200 en las rutas de lectura)', async () => {
    await http
      .get('/carrito')
      .set('Authorization', `Bearer ${tokenCliente}`)
      .expect(200);
    await http
      .get('/carrito/count')
      .set('Authorization', `Bearer ${tokenCliente}`)
      .expect(200);
  });
});
