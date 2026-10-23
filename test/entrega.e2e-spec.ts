import { type INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { EstadoGenerico, RolUsuario, TipoPuntoEntrega } from '@prisma/client';
import request from 'supertest';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

const TEST_URL = process.env.TEST_DATABASE_URL;
const describeDb = TEST_URL ? describe : describe.skip;

const noopThrottlerStorage = {
  increment: () =>
    Promise.resolve({ totalHits: 0, timeToExpire: 0, isBlocked: false, timeToBlockExpire: 0 }),
};

describeDb('Entrega HTTP (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let prisma: PrismaService;
  let jwt: JwtService;

  const sufijo = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const JWT_SECRET = `e2e-entrega-${sufijo}`;

  let tokenAdmin = '';
  let tokenEmpleado = '';
  let tokenCliente = '';

  let puntoRecojoId = 0;

  async function crearUsuario(nombre: string, rol: RolUsuario) {
    return prisma.usuario.create({
      data: {
        nombre: `${nombre} ${sufijo}`,
        apellido: 'Apellido',
        email: `${nombre.toLowerCase()}-${sufijo}@example.com`,
        rol,
      },
      select: { id_usuario: true, email: true, rol: true },
    });
  }

  function auth(token: string) {
    return { Authorization: `Bearer ${token}` };
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_URL as string;
    process.env.DIRECT_URL = TEST_URL as string;
    process.env.NODE_ENV = 'test';
    process.env.FRONTEND_URL = process.env.FRONTEND_URL ?? 'http://localhost:5173';
    process.env.JWT_SECRET = JWT_SECRET;

    const { AppModule } = await import('../src/app.module.js');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ThrottlerStorage)
      .useValue(noopThrottlerStorage)
      .compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    http = request(app.getHttpServer());
    prisma = app.get(PrismaService);
    jwt = new JwtService({ secret: JWT_SECRET });

    const admin = await crearUsuario('Admin', RolUsuario.ADMIN);
    const empleado = await crearUsuario('Empleado', RolUsuario.EMPLEADO);
    const cliente = await crearUsuario('Cliente', RolUsuario.CLIENTE);

    tokenAdmin = jwt.sign({ sub: admin.id_usuario, email: admin.email, role: admin.rol });
    tokenEmpleado = jwt.sign({
      sub: empleado.id_usuario,
      email: empleado.email,
      role: empleado.rol,
    });
    tokenCliente = jwt.sign({ sub: cliente.id_usuario, email: cliente.email, role: cliente.rol });
  });

  afterAll(async () => {
    await app?.close();
  });

  it('requiere autenticación en rutas admin (401)', async () => {
    await http.get('/admin/puntos-entrega').expect(401);
    await http.post('/admin/puntos-entrega').send({ nombre: 'x', tipo: 'RECOJO_TIENDA' }).expect(401);
    await http.patch('/admin/puntos-entrega/1').send({ nombre: 'x' }).expect(401);
    await http.patch('/admin/puntos-entrega/1/estado').send({ estado: 'Inactivo' }).expect(401);
    await http.get('/admin/configuracion-entrega').expect(401);
    await http.patch('/admin/configuracion-entrega').send({ montoMinimoDelivery: 0 }).expect(401);
  });

  it('crea puntos de entrega y exige nombre único (409)', async () => {
    const nombreRecojo = `Tienda ${sufijo}`;
    const response = await http
      .post('/admin/puntos-entrega')
      .set(auth(tokenAdmin))
      .send({
        nombre: nombreRecojo,
        descripcion: 'Punto de retiro',
        referencia: 'Frente al local',
        tipo: TipoPuntoEntrega.RECOJO_TIENDA,
        orden: 1,
      })
      .expect(201);

    puntoRecojoId = response.body.data.idPuntoEntrega;
    expect(response.body.data).toEqual(
      expect.objectContaining({
        nombre: nombreRecojo,
        tipo: 'RECOJO_TIENDA',
        estado: 'Activo',
      }),
    );

    // `orden` is optional: omitting it must not fail validation.
    await http
      .post('/admin/puntos-entrega')
      .set(auth(tokenAdmin))
      .send({ nombre: nombreRecojo, tipo: TipoPuntoEntrega.RECOJO_TIENDA })
      .expect(409);

    // Case-insensitive duplicate (no DB unique index covers this).
    await http
      .post('/admin/puntos-entrega')
      .set(auth(tokenAdmin))
      .send({ nombre: nombreRecojo.toUpperCase(), tipo: TipoPuntoEntrega.RECOJO_TIENDA })
      .expect(409);

    await http
      .post('/admin/puntos-entrega')
      .set(auth(tokenAdmin))
      .send({
        nombre: `Punto ${sufijo}`,
        descripcion: 'Punto de entrega',
        tipo: TipoPuntoEntrega.PUNTO_ENTREGA,
        orden: 2,
      })
      .expect(201);
  });

  it('resuelve carreras de creación con 201 + 409 (exacta y case-insensitive)', async () => {
    const nombre = `Carrera ${sufijo}`;
    const [uno, dos] = await Promise.all([
      http.post('/admin/puntos-entrega').set(auth(tokenAdmin)).send({ nombre, tipo: TipoPuntoEntrega.RECOJO_TIENDA }),
      http.post('/admin/puntos-entrega').set(auth(tokenAdmin)).send({ nombre, tipo: TipoPuntoEntrega.RECOJO_TIENDA }),
    ]);

    expect([uno.status, dos.status].sort()).toEqual([201, 409]);

    const nombreCase = `Carrera Case ${sufijo}`;
    const [tres, cuatro] = await Promise.all([
      http
        .post('/admin/puntos-entrega')
        .set(auth(tokenAdmin))
        .send({ nombre: nombreCase, tipo: TipoPuntoEntrega.RECOJO_TIENDA }),
      http
        .post('/admin/puntos-entrega')
        .set(auth(tokenAdmin))
        .send({ nombre: nombreCase.toLowerCase(), tipo: TipoPuntoEntrega.RECOJO_TIENDA }),
    ]);

    expect([tres.status, cuatro.status].sort()).toEqual([201, 409]);
  });

  it('aplica RBAC y paginación de lectura pública/admin', async () => {
    const empleadoList = await http.get('/admin/puntos-entrega?page=1&limit=2').set(auth(tokenEmpleado)).expect(200);
    expect(empleadoList.body.data.length).toBeGreaterThan(0);
    expect(empleadoList.body.meta).toEqual({ page: 1, limit: 2, total: expect.any(Number) });

    await http.get('/admin/puntos-entrega').set(auth(tokenCliente)).expect(403);
    await http.post('/admin/puntos-entrega').set(auth(tokenEmpleado)).send({ nombre: `No`, tipo: TipoPuntoEntrega.RECOJO_TIENDA }).expect(403);
    await http.patch(`/admin/puntos-entrega/${puntoRecojoId}`).set(auth(tokenEmpleado)).send({ nombre: 'X' }).expect(403);
    await http.patch(`/admin/puntos-entrega/${puntoRecojoId}/estado`).set(auth(tokenEmpleado)).send({ estado: 'Inactivo' }).expect(403);

    const publicos = await http
      .get(`/entrega/puntos?tipo=${TipoPuntoEntrega.RECOJO_TIENDA}&page=1&limit=10`)
      .expect(200);
    expect(
      publicos.body.data.some(
        (p: { tipo: string; estado: string }) =>
          p.tipo === 'RECOJO_TIENDA' && p.estado === 'Activo',
      ),
    ).toBe(true);
    expect(publicos.body.data.every((p: { tipo: string }) => p.tipo === 'RECOJO_TIENDA')).toBe(true);
    expect(publicos.body.meta.page).toBe(1);

    const adminFiltered = await http
      .get(`/admin/puntos-entrega?estado=${EstadoGenerico.Activo}&tipo=${TipoPuntoEntrega.RECOJO_TIENDA}`)
      .set(auth(tokenAdmin))
      .expect(200);
    expect(
      adminFiltered.body.data.every(
        (p: { estado: string; tipo: string }) =>
          p.estado === 'Activo' && p.tipo === 'RECOJO_TIENDA',
      ),
    ).toBe(true);
  });

  it('valida 400, 404 y PUT/DELETE sin soporte', async () => {
    await http
      .post('/admin/puntos-entrega')
      .set(auth(tokenAdmin))
      .send({ nombre: '   ', tipo: TipoPuntoEntrega.RECOJO_TIENDA })
      .expect(400);
    await http
      .post('/admin/puntos-entrega')
      .set(auth(tokenAdmin))
      .send({ nombre: 'Mal', tipo: 'OTRO' })
      .expect(400);

    // Query filters are validated enums (IsEnum), not raw strings.
    await http.get('/entrega/puntos?tipo=OTRO').expect(400);
    await http.get('/admin/puntos-entrega?tipo=OTRO').set(auth(tokenAdmin)).expect(400);
    await http.get('/admin/puntos-entrega?estado=OTRO').set(auth(tokenAdmin)).expect(400);

    await http.patch('/admin/puntos-entrega/999999').set(auth(tokenAdmin)).send({ nombre: 'Nada' }).expect(404);
    await http.patch('/admin/puntos-entrega/999999/estado').set(auth(tokenAdmin)).send({ estado: 'Inactivo' }).expect(404);
    await http.put(`/admin/puntos-entrega/${puntoRecojoId}`).set(auth(tokenAdmin)).send({ nombre: 'x' }).expect(404);
    await http.delete(`/admin/puntos-entrega/${puntoRecojoId}`).set(auth(tokenAdmin)).expect(404);
  });

  it('gestiona la configuración singleton y devuelve montoMinimoDelivery como string', async () => {
    const getPublic = await http.get('/entrega/configuracion').expect(200);
    expect(getPublic.body.data.montoMinimoDelivery).toEqual(expect.any(String));
    expect(Number(getPublic.body.data.montoMinimoDelivery)).toBeGreaterThanOrEqual(0);

    const getAdmin = await http.get('/admin/configuracion-entrega').set(auth(tokenAdmin)).expect(200);
    expect(getAdmin.body.data.id).toBe(1);

    const patched = await http
      .patch('/admin/configuracion-entrega')
      .set(auth(tokenAdmin))
      .send({ montoMinimoDelivery: 0, mensajeDelivery: 'Entrega gratuita' })
      .expect(200);
    expect(patched.body.data.montoMinimoDelivery).toBe('0');
    expect(patched.body.data.mensajeDelivery).toBe('Entrega gratuita');

    await http
      .patch('/admin/configuracion-entrega')
      .set(auth(tokenAdmin))
      .send({ montoMinimoDelivery: -1 })
      .expect(400);
    await http.patch('/admin/configuracion-entrega').set(auth(tokenAdmin)).send({}).expect(400);
  });

  it('exige al menos un RECOJO_TIENDA activo y permite crear/activar el primero', async () => {
    // Disposable branch: normalize so the "last active" rule is deterministic.
    await prisma.puntoEntrega.updateMany({
      where: { tipo: TipoPuntoEntrega.RECOJO_TIENDA, estado: EstadoGenerico.Activo },
      data: { estado: EstadoGenerico.Inactivo },
    });

    // Edge case: zero active rows -> creating the first one is allowed.
    const primero = await http
      .post('/admin/puntos-entrega')
      .set(auth(tokenAdmin))
      .send({ nombre: `Recojo primero ${sufijo}`, tipo: TipoPuntoEntrega.RECOJO_TIENDA, orden: 10 })
      .expect(201);
    const primeroId = primero.body.data.idPuntoEntrega;
    expect(primero.body.data.estado).toBe('Activo');

    // Edge case: zero active rows -> activating an inactive one is allowed.
    await prisma.puntoEntrega.update({
      where: { idPuntoEntrega: primeroId },
      data: { estado: EstadoGenerico.Inactivo },
    });
    const activado = await http
      .patch(`/admin/puntos-entrega/${primeroId}/estado`)
      .set(auth(tokenAdmin))
      .send({ estado: EstadoGenerico.Activo })
      .expect(200);
    expect(activado.body.data.estado).toBe('Activo');

    // Last active row: PATCH /:id/estado cannot deactivate it.
    const conflictoEstado = await http
      .patch(`/admin/puntos-entrega/${primeroId}/estado`)
      .set(auth(tokenAdmin))
      .send({ estado: EstadoGenerico.Inactivo })
      .expect(409);
    expect(conflictoEstado.body.message).toContain('RECOJO_TIENDA');

    // Last active row: PATCH /:id cannot deactivate it either.
    await http
      .patch(`/admin/puntos-entrega/${primeroId}`)
      .set(auth(tokenAdmin))
      .send({ estado: EstadoGenerico.Inactivo })
      .expect(409);

    // Last active row: changing its type would also leave zero.
    await http
      .patch(`/admin/puntos-entrega/${primeroId}`)
      .set(auth(tokenAdmin))
      .send({ tipo: TipoPuntoEntrega.PUNTO_ENTREGA })
      .expect(409);

    // Race: two simultaneous deactivations must leave at least one active.
    const segundo = await http
      .post('/admin/puntos-entrega')
      .set(auth(tokenAdmin))
      .send({ nombre: `Recojo segundo ${sufijo}`, tipo: TipoPuntoEntrega.RECOJO_TIENDA, orden: 11 })
      .expect(201);
    const segundoId = segundo.body.data.idPuntoEntrega;

    const dos = await Promise.all([
      http
        .patch(`/admin/puntos-entrega/${primeroId}/estado`)
        .set(auth(tokenAdmin))
        .send({ estado: EstadoGenerico.Inactivo }),
      http
        .patch(`/admin/puntos-entrega/${segundoId}`)
        .set(auth(tokenAdmin))
        .send({ estado: EstadoGenerico.Inactivo }),
    ]);

    expect(dos.map((r) => r.status).sort()).toEqual([200, 409]);
    const activos = await prisma.puntoEntrega.findMany({
      where: { tipo: TipoPuntoEntrega.RECOJO_TIENDA, estado: EstadoGenerico.Activo },
      select: { idPuntoEntrega: true },
    });
    expect(activos.length).toBe(1);
  });

  it('rompe el borrado directo con trigger real', async () => {
    const basura = await prisma.puntoEntrega.create({
      data: {
        nombre: `Basura ${sufijo}`,
        tipo: TipoPuntoEntrega.RECOJO_TIENDA,
        estado: EstadoGenerico.Activo,
      },
      select: { idPuntoEntrega: true },
    });

    await expect(
      prisma.puntoEntrega.delete({ where: { idPuntoEntrega: basura.idPuntoEntrega } }),
    ).rejects.toThrow('No se permite borrar registros de punto_entrega');
  });
});
