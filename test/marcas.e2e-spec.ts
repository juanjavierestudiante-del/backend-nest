import { type INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { RolUsuario } from '@prisma/client';
import request from 'supertest';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

/**
 * HTTP e2e for the brand module. Boots the real AppModule so guards,
 * ValidationPipe and Prisma run as in production.
 *
 *   TEST_DATABASE_URL="postgresql://…@…-pooler.…/neondb?sslmode=require" \
 *     pnpm test:e2e -- marcas
 *
 * Run it against a throwaway Neon branch. Without TEST_DATABASE_URL the suite
 * is skipped.
 */
const TEST_URL = process.env.TEST_DATABASE_URL;
const describeDb = TEST_URL ? describe : describe.skip;

const noopThrottlerStorage = {
  increment: () =>
    Promise.resolve({ totalHits: 0, timeToExpire: 0, isBlocked: false, timeToBlockExpire: 0 }),
};

async function medir<T>(label: string, fn: () => Promise<T>): Promise<T> {
  const inicio = performance.now();
  const resultado = await fn();
  if (process.env.PERF_LOG === 'true') {
    console.info(`[perf] ${label}: ${(performance.now() - inicio).toFixed(1)}ms`);
  }
  return resultado;
}

describeDb('Marcas HTTP (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let prisma: PrismaService;
  let jwt: JwtService;

  const sufijo = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const JWT_SECRET = `e2e-marca-${sufijo}`;

  let tokenAdmin = '';
  let tokenEmpleado = '';
  let tokenCliente = '';

  let marcaId = 0;
  let marcaNombre = '';

  const authAdmin = () => ({ Authorization: `Bearer ${tokenAdmin}` });
  const authEmpleado = () => ({ Authorization: `Bearer ${tokenEmpleado}` });
  const authCliente = () => ({ Authorization: `Bearer ${tokenCliente}` });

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

  function crearMarca(cuerpo: Record<string, unknown>, token = tokenAdmin): request.Test {
    return http.post('/admin/marcas').set('Authorization', `Bearer ${token}`).send(cuerpo);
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

  it('las rutas admin exigen token (401) y el listado público es anónimo', async () => {
    await http.get('/admin/marcas').expect(401);
    await http.post('/admin/marcas').send({ nombre: 'X' }).expect(401);
    await http.patch('/admin/marcas/1').send({ nombre: 'X' }).expect(401);
    await http.patch('/admin/marcas/1/estado').send({ estado: 'Activo' }).expect(401);

    const publico = await http.get('/marcas').expect(200);
    expect(publico.body).toHaveProperty('data');
    expect(publico.body).toHaveProperty('meta');
  });

  it('crea una marca, recorta el nombre y solo expone los campos públicos', async () => {
    marcaNombre = `Acme ${sufijo}`;
    const res = await crearMarca({ nombre: `  ${marcaNombre}  ` }).expect(201);

    marcaId = res.body.data.idMarca;
    expect(res.body.data).toEqual({
      idMarca: marcaId,
      nombre: marcaNombre,
      estado: 'Activo',
    });
  });

  it('valida el cuerpo y rechaza estado en create/update (400)', async () => {
    await crearMarca({ nombre: '   ' }).expect(400);
    await crearMarca({ nombre: `Otra ${sufijo}`, estado: 'Inactivo' }).expect(400);
    await http.patch(`/admin/marcas/${marcaId}`).set(authAdmin()).send({}).expect(400);
    await http
      .patch(`/admin/marcas/${marcaId}/estado`)
      .set(authAdmin())
      .send({ estado: 'Borrado' })
      .expect(400);
  });

  it('aplica RBAC: EMPLEADO lee, pero no escribe; CLIENTE no entra', async () => {
    await http.get('/admin/marcas').set(authEmpleado()).expect(200);
    await http.get('/admin/marcas').set(authCliente()).expect(403);
    await crearMarca({ nombre: `No permitida ${sufijo}` }, tokenEmpleado).expect(403);
    await http
      .patch(`/admin/marcas/${marcaId}`)
      .set(authEmpleado())
      .send({ nombre: `Otro ${sufijo}` })
      .expect(403);
    await http
      .patch(`/admin/marcas/${marcaId}/estado`)
      .set(authEmpleado())
      .send({ estado: 'Inactivo' })
      .expect(403);
  });

  it('rechaza nombres duplicados, incluso con distinto casing (409)', async () => {
    await crearMarca({ nombre: marcaNombre }).expect(409);
    await crearMarca({ nombre: marcaNombre.toLowerCase() }).expect(409);
  });

  it('lista con { data, meta } y pagina; el público filtra inactivas', async () => {
    const admin = await medir('GET /admin/marcas', () =>
      http.get('/admin/marcas?page=1&limit=2').set(authAdmin()).expect(200),
    );
    expect(admin.body.data.length).toBeGreaterThan(0);
    expect(admin.body.data.length).toBeLessThanOrEqual(2);
    expect(admin.body.meta).toEqual({ page: 1, limit: 2, total: expect.any(Number) });

    const oculta = await crearMarca({ nombre: `Oculta ${sufijo}` }).expect(201);
    await http
      .patch(`/admin/marcas/${oculta.body.data.idMarca}/estado`)
      .set(authAdmin())
      .send({ estado: 'Inactivo' })
      .expect(200);

    const publico = await medir('GET /marcas', () =>
      http.get('/marcas?page=1&limit=50').expect(200),
    );
    const nombres = publico.body.data.map((marca: { nombre: string }) => marca.nombre);
    expect(nombres).toContain(marcaNombre);
    expect(nombres).not.toContain(`Oculta ${sufijo}`);
  });

  it('actualiza el nombre y rechaza colisiones (200/409)', async () => {
    const nuevo = `Acme Renombrada ${sufijo}`;
    const res = await http
      .patch(`/admin/marcas/${marcaId}`)
      .set(authAdmin())
      .send({ nombre: nuevo })
      .expect(200);
    expect(res.body.data.nombre).toBe(nuevo);
    marcaNombre = nuevo;

    const otra = await crearMarca({ nombre: `Otra marca ${sufijo}` }).expect(201);
    await http
      .patch(`/admin/marcas/${otra.body.data.idMarca}`)
      .set(authAdmin())
      .send({ nombre: nuevo.toLowerCase() })
      .expect(409);
  });

  it('devuelve 404 para ids inexistentes y para PUT/DELETE', async () => {
    await http.patch('/admin/marcas/999999').set(authAdmin()).send({ nombre: 'X' }).expect(404);
    await http
      .patch('/admin/marcas/999999/estado')
      .set(authAdmin())
      .send({ estado: 'Inactivo' })
      .expect(404);

    await http.put(`/admin/marcas/${marcaId}`).set(authAdmin()).send({ nombre: 'X' }).expect(404);
    await http.delete(`/admin/marcas/${marcaId}`).set(authAdmin()).expect(404);
  });

  it('en una carrera con dos POST idénticos devuelve 201 y 409', async () => {
    const nombre = `Carrera ${sufijo}`;
    const peticion = () =>
      http
        .post('/admin/marcas')
        .set(authAdmin())
        .send({ nombre })
        .then((res) => res.status);

    const estados = await Promise.all([peticion(), peticion()]);
    expect(estados.sort()).toEqual([201, 409]);
  });

  it('permite desactivar una marca en uso por una variante', async () => {
    const marca = await crearMarca({ nombre: `En uso ${sufijo}` }).expect(201);
    const idMarca = marca.body.data.idMarca;

    const categoria = await prisma.categoria.create({
      data: { nombre: `Cat marca ${sufijo}`, slug: `cat-marca-${sufijo}` },
      select: { idCategoria: true },
    });
    const producto = await prisma.producto.create({
      data: {
        idCategoria: categoria.idCategoria,
        nombre: `Producto marca ${sufijo}`,
        slug: `producto-marca-${sufijo}`,
      },
      select: { idProducto: true },
    });
    const variante = await prisma.productoVariante.findFirstOrThrow({
      where: { idProducto: producto.idProducto },
      select: { idVariante: true },
    });
    await prisma.productoVariante.update({
      where: { idVariante: variante.idVariante },
      data: { idMarca },
    });

    const res = await http
      .patch(`/admin/marcas/${idMarca}/estado`)
      .set(authAdmin())
      .send({ estado: 'Inactivo' })
      .expect(200);
    expect(res.body.data.estado).toBe('Inactivo');

    const varianteDb = await prisma.productoVariante.findUniqueOrThrow({
      where: { idVariante: variante.idVariante },
      select: { idMarca: true },
    });
    expect(varianteDb.idMarca).toBe(idMarca);
  });

  it('el trigger de borrado bloquea DELETE directo en la base', async () => {
    const marca = await crearMarca({ nombre: `Borrado ${sufijo}` }).expect(201);

    await expect(
      prisma.marca.delete({ where: { idMarca: marca.body.data.idMarca } }),
    ).rejects.toThrow(/No se permite borrar registros de marca/);
  });
});
