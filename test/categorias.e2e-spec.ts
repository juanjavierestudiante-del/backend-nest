import { type INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { EstadoGenerico, RolUsuario } from '@prisma/client';
import request from 'supertest';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

/**
 * HTTP e2e for the category module. Boots the real AppModule so guards,
 * ValidationPipe, controllers and Prisma triggers run as in production.
 *
 *   TEST_DATABASE_URL="postgresql://…@…-pooler.…/neondb?sslmode=require" \
 *     pnpm test:e2e -- categorias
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

describeDb('Categorías HTTP (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let prisma: PrismaService;
  let jwt: JwtService;

  const sufijo = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const JWT_SECRET = `e2e-cat-${sufijo}`;

  let tokenAdmin = '';
  let tokenEmpleado = '';
  let tokenCliente = '';

  let raizId = 0;
  let raizSlug = '';
  let raizNombre = '';
  let hijoId = 0;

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

  function crearCategoria(cuerpo: Record<string, unknown>, token = tokenAdmin): request.Test {
    return http.post('/admin/categorias').set('Authorization', `Bearer ${token}`).send(cuerpo);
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

  it('las rutas admin exigen token (401)', async () => {
    await http.get('/admin/categorias').expect(401);
    await http.post('/admin/categorias').send({ nombre: 'X' }).expect(401);
    await http.patch('/admin/categorias/1').send({ nombre: 'X' }).expect(401);
    await http.patch('/admin/categorias/1/estado').send({ estado: 'Activo' }).expect(401);
  });

  it('el catálogo público no exige token', async () => {
    const res = await http.get('/categorias').expect(200);
    expect(Array.isArray(res.body.data)).toBe(true);
  });

  it('crea una categoría, genera el slug y no expone campos internos', async () => {
    raizNombre = `Globos ${sufijo}`;
    const res = await crearCategoria({
      nombre: raizNombre,
      descripcion: 'Globos',
      orden: 1,
    }).expect(201);

    raizId = res.body.data.idCategoria;
    raizSlug = res.body.data.slug;
    expect(res.body.data).toMatchObject({
      idCategoriaPadre: null,
      orden: 1,
      estado: 'Activo',
      subcategorias: [],
    });
    expect(raizSlug).toBe(`globos-${sufijo}`);
    expect(res.body.data).not.toHaveProperty('imagenPublicId');
  });

  it('valida el cuerpo y rechaza slug/estado escritos por el cliente (400)', async () => {
    await crearCategoria({ nombre: `${raizNombre} 2`, slug: 'slug-manual' }).expect(400);
    await crearCategoria({ nombre: `${raizNombre} 3`, estado: 'Inactivo' }).expect(400);
    await crearCategoria({ nombre: '   ' }).expect(400);
    await crearCategoria({ nombre: `${raizNombre} 4`, idCategoriaPadre: 0 }).expect(400);
  });

  it('aplica RBAC: EMPLEADO lee, pero no escribe; CLIENTE no entra', async () => {
    await http.get('/admin/categorias').set(authEmpleado()).expect(200);
    await http.get('/admin/categorias').set(authCliente()).expect(403);
    await crearCategoria({ nombre: `No permitida ${sufijo}` }, tokenEmpleado).expect(403);
    await http
      .patch(`/admin/categorias/${raizId}`)
      .set(authEmpleado())
      .send({ orden: 2 })
      .expect(403);
    await http
      .patch(`/admin/categorias/${raizId}/estado`)
      .set(authEmpleado())
      .send({ estado: 'Inactivo' })
      .expect(403);
  });

  it('rechaza nombres duplicados, incluso con distinto casing (409)', async () => {
    await crearCategoria({ nombre: raizNombre }).expect(409);
    await crearCategoria({ nombre: raizNombre.toLowerCase() }).expect(409);

    const base = `Café ${sufijo}`;
    await crearCategoria({ nombre: base }).expect(201);
    await crearCategoria({ nombre: `Cafe ${sufijo}` }).expect(409);
  });

  it('anida el árbol, lo entrega en { data } y filtra inactivas en público', async () => {
    const res = await crearCategoria({
      nombre: `Niños ${sufijo}`,
      idCategoriaPadre: raizId,
    }).expect(201);
    hijoId = res.body.data.idCategoria;

    const admin = await medir('GET /admin/categorias', () =>
      http.get('/admin/categorias').set(authAdmin()).expect(200),
    );
    const nodoRaiz = admin.body.data.find(
      (nodo: { idCategoria: number }) => nodo.idCategoria === raizId,
    );
    expect(
      nodoRaiz.subcategorias.map((nodo: { idCategoria: number }) => nodo.idCategoria),
    ).toContain(hijoId);

    const publico = await medir('GET /categorias', () => http.get('/categorias').expect(200));
    expect(publico.body.data[0]).toHaveProperty('subcategorias');

    const detalle = await http.get(`/categorias/${raizSlug}`).expect(200);
    expect(detalle.body.data.idCategoria).toBe(raizId);
    expect(detalle.body.data.subcategorias[0].idCategoria).toBe(hijoId);
  });

  it('devuelve 404 para ids/slugs inexistentes y para PUT/DELETE', async () => {
    await http.get('/admin/categorias/999999').set(authAdmin()).expect(404);
    await http.patch('/admin/categorias/999999').set(authAdmin()).send({ orden: 1 }).expect(404);
    await http
      .patch('/admin/categorias/999999/estado')
      .set(authAdmin())
      .send({ estado: 'Inactivo' })
      .expect(404);
    await crearCategoria({ nombre: `Huérfana ${sufijo}`, idCategoriaPadre: 999999 }).expect(404);
    await http.get('/categorias/no-existe').expect(404);

    await http.put(`/admin/categorias/${raizId}`).set(authAdmin()).send({ orden: 3 }).expect(404);
    await http.delete(`/admin/categorias/${raizId}`).set(authAdmin()).expect(404);
  });

  it('desactiva en cascada categorías y productos (regla 17, trigger real)', async () => {
    const raiz = await crearCategoria({ nombre: `Cascada ${sufijo}` }).expect(201);
    const aId = raiz.body.data.idCategoria;
    const b = await crearCategoria({ nombre: `Cascada B ${sufijo}`, idCategoriaPadre: aId }).expect(
      201,
    );
    const bId = b.body.data.idCategoria;
    const c = await crearCategoria({ nombre: `Cascada C ${sufijo}`, idCategoriaPadre: bId }).expect(
      201,
    );
    const cId = c.body.data.idCategoria;

    const producto = await prisma.producto.create({
      data: { idCategoria: cId, nombre: `Producto ${sufijo}`, slug: `producto-${sufijo}` },
      select: { idProducto: true },
    });

    const res = await http
      .patch(`/admin/categorias/${aId}/estado`)
      .set(authAdmin())
      .send({ estado: 'Inactivo' })
      .expect(200);

    expect(res.body.data.estado).toBe('Inactivo');
    expect(res.body.hijosInactivados).toBe(2);

    const filas = await prisma.categoria.findMany({
      where: { idCategoria: { in: [aId, bId, cId] } },
      select: { estado: true },
    });
    expect(filas.every((fila) => fila.estado === EstadoGenerico.Inactivo)).toBe(true);
    const productoDb = await prisma.producto.findUniqueOrThrow({
      where: { idProducto: producto.idProducto },
      select: { estado: true },
    });
    expect(productoDb.estado).toBe('Inactivo');

    const publico = await http.get('/categorias').expect(200);
    expect(
      publico.body.data.some((nodo: { idCategoria: number }) => nodo.idCategoria === aId),
    ).toBe(false);
    await http.get(`/categorias/${raiz.body.data.slug}`).expect(404);
  });

  it('provoca el trigger de padre inactivo al crear (409)', async () => {
    const raiz = await prisma.categoria.create({
      data: {
        nombre: `Padre inactivo ${sufijo}`,
        slug: `padre-inactivo-${sufijo}`,
        estado: EstadoGenerico.Inactivo,
      },
      select: { idCategoria: true },
    });

    const res = await crearCategoria({
      nombre: `Hija ${sufijo}`,
      idCategoriaPadre: raiz.idCategoria,
    }).expect(409);
    expect(res.body.message).toBe('No se puede activar una categoría bajo una categoría inactiva.');
  });

  it('provoca el trigger de categoría con productos al crear una hija (regla 19, 409)', async () => {
    const raiz = await crearCategoria({ nombre: `Con producto ${sufijo}` }).expect(201);
    const idCategoria = raiz.body.data.idCategoria;
    await prisma.producto.create({
      data: {
        idCategoria,
        nombre: `Producto hoja ${sufijo}`,
        slug: `producto-hoja-${sufijo}`,
      },
    });

    const res = await crearCategoria({
      nombre: `Hija de producto ${sufijo}`,
      idCategoriaPadre: idCategoria,
    }).expect(409);
    expect(res.body.message).toBe('Una categoría con productos no admite subcategorías.');
  });

  it('bloquea ciclos directos y descendientes (400)', async () => {
    const a = await crearCategoria({ nombre: `Ciclo A ${sufijo}` }).expect(201);
    const aId = a.body.data.idCategoria;
    const b = await crearCategoria({ nombre: `Ciclo B ${sufijo}`, idCategoriaPadre: aId }).expect(
      201,
    );
    const bId = b.body.data.idCategoria;
    const c = await crearCategoria({ nombre: `Ciclo C ${sufijo}`, idCategoriaPadre: bId }).expect(
      201,
    );
    const cId = c.body.data.idCategoria;

    const directo = await http
      .patch(`/admin/categorias/${aId}`)
      .set(authAdmin())
      .send({ idCategoriaPadre: aId })
      .expect(400);
    expect(directo.body.message).toContain('subcategoría');

    const descendiente = await http
      .patch(`/admin/categorias/${aId}`)
      .set(authAdmin())
      .send({ idCategoriaPadre: cId })
      .expect(400);
    expect(descendiente.body.message).toContain('subcategoría');
  });

  it('en una carrera con dos POST idénticos devuelve 201 y 409', async () => {
    const nombre = `Carrera ${sufijo}`;
    const peticion = () =>
      http
        .post('/admin/categorias')
        .set(authAdmin())
        .send({ nombre })
        .then((res) => res.status);

    const estados = await Promise.all([peticion(), peticion()]);
    expect(estados.sort()).toEqual([201, 409]);
  });

  it('el trigger de borrado bloquea DELETE directo en la base', async () => {
    const raiz = await crearCategoria({ nombre: `Borrado ${sufijo}` }).expect(201);
    const idCategoria = raiz.body.data.idCategoria;

    await expect(prisma.categoria.delete({ where: { idCategoria } })).rejects.toThrow(
      /No se permite borrar registros de categoria/,
    );
  });

  it('rechaza activar una hija bajo un padre inactivo (409, trigger real)', async () => {
    const padre = await prisma.categoria.create({
      data: {
        nombre: `Padre off ${sufijo}`,
        slug: `padre-off-${sufijo}`,
        estado: EstadoGenerico.Inactivo,
      },
      select: { idCategoria: true },
    });
    const hija = await prisma.categoria.create({
      data: {
        nombre: `Hija off ${sufijo}`,
        slug: `hija-off-${sufijo}`,
        idCategoriaPadre: padre.idCategoria,
        estado: EstadoGenerico.Inactivo,
      },
      select: { idCategoria: true },
    });

    const res = await http
      .patch(`/admin/categorias/${hija.idCategoria}/estado`)
      .set(authAdmin())
      .send({ estado: 'Activo' })
      .expect(409);
    expect(res.body.message).toBe('No se puede activar una categoría bajo una categoría inactiva.');
  });

  it('idempotente al fijar el mismo estado', async () => {
    const res = await http
      .patch(`/admin/categorias/${raizId}/estado`)
      .set(authAdmin())
      .send({ estado: 'Activo' })
      .expect(200);
    expect(res.body.data.estado).toBe('Activo');
    expect(res.body.hijosInactivados).toBe(0);
  });
});
