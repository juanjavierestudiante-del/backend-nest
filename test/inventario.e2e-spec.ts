import { type INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { RolUsuario, TipoMovimiento } from '@prisma/client';
import request from 'supertest';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

/**
 * HTTP e2e for the inventory back office. Boots the real AppModule so the
 * class-level @Roles(ADMIN, EMPLEADO), the global ValidationPipe and the DTO
 * shaping run exactly as in production.
 *
 *   TEST_DATABASE_URL="postgresql://…@…-pooler.…/neondb?sslmode=require" \
 *     pnpm test:e2e
 *
 * Creates users and a catalog on a throwaway Neon branch. Without
 * TEST_DATABASE_URL the suite is skipped.
 */
const TEST_URL = process.env.TEST_DATABASE_URL;
const describeDb = TEST_URL ? describe : describe.skip;

const noopThrottlerStorage = {
  increment: () =>
    Promise.resolve({ totalHits: 0, timeToExpire: 0, isBlocked: false, timeToBlockExpire: 0 }),
};

describeDb('Inventario HTTP — movimientos y stock (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let prisma: PrismaService;
  let jwt: JwtService;

  const sufijo = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const JWT_SECRET = `e2e-inv-${sufijo}`;

  let tokenCliente = '';
  let tokenAdmin = '';
  let tokenEmpleado = '';

  let cliente: { id_usuario: number; email: string; rol: RolUsuario };
  let admin: { id_usuario: number; email: string; rol: RolUsuario };
  let empleado: { id_usuario: number; email: string; rol: RolUsuario };

  let varianteId = 0;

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

  function fijarStock(stock: number) {
    return prisma.inventario.update({
      where: { idVariante: varianteId },
      data: { stockActual: stock },
    });
  }

  async function stockDe() {
    return (
      await prisma.inventario.findUniqueOrThrow({ where: { idVariante: varianteId } })
    ).stockActual;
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

    cliente = await crearUsuario('Cliente', RolUsuario.CLIENTE);
    admin = await crearUsuario('Admin', RolUsuario.ADMIN);
    empleado = await crearUsuario('Empleado', RolUsuario.EMPLEADO);

    const categoria = await prisma.categoria.create({
      data: { nombre: `Cat ${sufijo}`, slug: `cat-${sufijo}` },
    });
    const producto = await prisma.producto.create({
      data: {
        idCategoria: categoria.idCategoria,
        nombre: `Prod ${sufijo}`,
        slug: `prod-${sufijo}`,
      },
    });
    const productoFull = await prisma.producto.findUniqueOrThrow({
      where: { idProducto: producto.idProducto },
    });
    await prisma.$transaction(async (tx) => {
      const pres = await tx.presentacion.create({
        data: {
          idProducto: producto.idProducto,
          nombre: 'Unidad',
          unidadesReferencia: 1,
          salto: 1,
          minimo: 1,
          principal: true,
        },
      });
      await tx.precioPresentacion.create({
        data: {
          idListaPrecio: productoFull.idListaPrincipal!,
          idPresentacion: pres.idPresentacion,
          precioUnitario: '10.0000',
        },
      });
    });
    // The product trigger already created the single variant + its inventory.
    varianteId = (
      await prisma.productoVariante.findFirstOrThrow({
        where: { idProducto: producto.idProducto },
        select: { idVariante: true },
      })
    ).idVariante;
    await prisma.producto.update({
      where: { idProducto: producto.idProducto },
      data: { estado: 'Activo' },
    });

    tokenCliente = jwt.sign({
      sub: cliente.id_usuario,
      email: cliente.email,
      role: cliente.rol,
    });
    tokenAdmin = jwt.sign({ sub: admin.id_usuario, email: admin.email, role: admin.rol });
    tokenEmpleado = jwt.sign({
      sub: empleado.id_usuario,
      email: empleado.email,
      role: empleado.rol,
    });
  });

  afterAll(async () => {
    await app?.close();
  });

  // ---- Auth / RBAC on every route ----
  it('sin token => 401 en las cuatro rutas', async () => {
    await http.post('/inventario/movimientos').send({}).expect(401);
    await http.get('/inventario/stock').expect(401);
    await http.get(`/inventario/stock/${varianteId}`).expect(401);
    await http.get('/inventario/movimientos').expect(401);
  });

  it('CLIENTE => 403 en las cuatro rutas', async () => {
    const auth = { Authorization: `Bearer ${tokenCliente}` };
    await http.post('/inventario/movimientos').set(auth).send({}).expect(403);
    await http.get('/inventario/stock').set(auth).expect(403);
    await http.get(`/inventario/stock/${varianteId}`).set(auth).expect(403);
    await http.get('/inventario/movimientos').set(auth).expect(403);
  });

  // ---- Validation ----
  it('movimiento sin motivo en Merma => 400', async () => {
    await http
      .post('/inventario/movimientos')
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ idVariante: varianteId, tipo: TipoMovimiento.Merma, cantidad: -1 })
      .expect(400);
  });

  it('tipo Venta => 400 (exclusivo del flujo de pedidos)', async () => {
    await http
      .post('/inventario/movimientos')
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ idVariante: varianteId, tipo: TipoMovimiento.Venta, cantidad: -1 })
      .expect(400);
  });

  it('stock que quedaría negativo => 400', async () => {
    await fijarStock(5);
    await http
      .post('/inventario/movimientos')
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ idVariante: varianteId, tipo: TipoMovimiento.Ajuste, cantidad: -10, motivo: 'x' })
      .expect(400);
    expect(await stockDe()).toBe(5);
  });

  it('variante inexistente: POST => 400, GET stock/:id => 404', async () => {
    await http
      .post('/inventario/movimientos')
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ idVariante: 999_999_999, tipo: TipoMovimiento.Compra, cantidad: 1 })
      .expect(400);
    await http
      .get('/inventario/stock/999999999')
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .expect(404);
  });

  // ---- Happy path + coherent ledger ----
  it('empleado registra una Compra => 201 con stock y bitácora coherentes', async () => {
    await fijarStock(5);
    const res = await http
      .post('/inventario/movimientos')
      .set('Authorization', `Bearer ${tokenEmpleado}`)
      .send({ idVariante: varianteId, tipo: TipoMovimiento.Compra, cantidad: 5 })
      .expect(201);

    expect(res.body.tipo).toBe('Compra');
    expect(res.body.cantidad).toBe(5);
    expect(res.body.stockAnterior).toBe(5);
    expect(res.body.stockNuevo).toBe(10);
    expect(res.body.idUsuario).toBe(empleado.id_usuario);
    expect(res.body.nombreUsuario).toContain('Empleado');
    expect(res.body).not.toHaveProperty('email');
    expect(res.body.stockAnterior + res.body.cantidad).toBe(res.body.stockNuevo);

    expect(await stockDe()).toBe(10);
    const enDb = await prisma.movimientoInventario.findUniqueOrThrow({
      where: { idMovimiento: res.body.idMovimiento },
    });
    expect(enDb.stockAnterior + enDb.cantidad).toBe(enDb.stockNuevo);
    expect(enDb.stockNuevo).toBe(10);
  });

  it('ADMIN puede registrar y leer igual que EMPLEADO', async () => {
    await http
      .post('/inventario/movimientos')
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ idVariante: varianteId, tipo: TipoMovimiento.Ajuste, cantidad: -2, motivo: 'conteo' })
      .expect(201);
    await http.get('/inventario/stock').set('Authorization', `Bearer ${tokenAdmin}`).expect(200);
    await http
      .get('/inventario/movimientos')
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .expect(200);
  });

  // ---- Reads ----
  it('GET /inventario/stock devuelve página con meta y campos planos', async () => {
    const res = await http
      .get('/inventario/stock?limit=5')
      .set('Authorization', `Bearer ${tokenEmpleado}`)
      .expect(200);

    expect(res.body.meta).toMatchObject({ page: 1, limit: 5 });
    expect(res.body.meta.total).toBeGreaterThan(0);
    expect(res.body.data.length).toBeGreaterThan(0);
    // Other suites add variants, so assert the row shape generically; the
    // dedicated :idVariante test checks our own variant.
    const fila = res.body.data[0];
    expect(fila.sku).toBeTruthy();
    expect(typeof fila.estadoVariante).toBe('string');
    expect(typeof fila.nombreProducto).toBe('string');
    expect(typeof fila.stockActual).toBe('number');
  });

  it('GET /inventario/stock/:idVariante devuelve el stock de la variante', async () => {
    const res = await http
      .get(`/inventario/stock/${varianteId}`)
      .set('Authorization', `Bearer ${tokenEmpleado}`)
      .expect(200);
    expect(res.body.idVariante).toBe(varianteId);
    expect(typeof res.body.stockActual).toBe('number');
  });

  it('filtros de historial: idVariante, tipo y rango de fechas', async () => {
    const auth = { Authorization: `Bearer ${tokenEmpleado}` };

    const porVariante = await http
      .get(`/inventario/movimientos?idVariante=${varianteId}`)
      .set(auth)
      .expect(200);
    expect(porVariante.body.data.length).toBeGreaterThan(0);
    expect(
      porVariante.body.data.every((m: { idVariante: number }) => m.idVariante === varianteId),
    ).toBe(true);

    const porTipo = await http
      .get('/inventario/movimientos?tipo=Compra')
      .set(auth)
      .expect(200);
    expect(porTipo.body.data.length).toBeGreaterThan(0);
    expect(
      porTipo.body.data.every((m: { tipo: string }) => m.tipo === 'Compra'),
    ).toBe(true);

    const desde = new Date(Date.now() - 3_600_000).toISOString();
    const hasta = new Date(Date.now() + 3_600_000).toISOString();
    const enRango = await http
      .get(`/inventario/movimientos?desde=${desde}&hasta=${hasta}`)
      .set(auth)
      .expect(200);
    expect(enRango.body.data.length).toBeGreaterThan(0);

    const futuro = new Date(Date.now() + 7_200_000).toISOString();
    const vacio = await http
      .get(`/inventario/movimientos?desde=${futuro}`)
      .set(auth)
      .expect(200);
    expect(vacio.body.meta.total).toBe(0);

    // Newest first.
    const fechas = enRango.body.data.map((m: { fecha: string }) => new Date(m.fecha).getTime());
    expect([...fechas].sort((a, b) => b - a)).toEqual(fechas);
  });

  it('filtros inválidos: tipo y fechas => 400; limit=1000 => 400', async () => {
    const auth = { Authorization: `Bearer ${tokenEmpleado}` };
    await http.get('/inventario/movimientos?tipo=NO_EXISTE').set(auth).expect(400);
    await http.get('/inventario/movimientos?desde=no-es-fecha').set(auth).expect(400);
    await http.get('/inventario/movimientos?hasta=2026-13-45').set(auth).expect(400);
    await http.get('/inventario/movimientos?limit=1000').set(auth).expect(400);
    await http.get('/inventario/stock?limit=1000').set(auth).expect(400);
  });
});
