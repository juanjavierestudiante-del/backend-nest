import { type INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { RolUsuario } from '@prisma/client';
import request from 'supertest';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

/**
 * HTTP e2e for POST /carrito/items. Exercises the error matrix, the additive
 * semantics for an existing (variant, presentation) pair, stock and line caps,
 * and the concurrent-add race.
 *
 *   TEST_DATABASE_URL="postgresql://…@…-pooler.…/neondb?sslmode=require" \
 *     pnpm test:e2e
 *
 * Creates its own users and catalog on a disposable Neon branch.
 */
const TEST_URL = process.env.TEST_DATABASE_URL;
const describeDb = TEST_URL ? describe : describe.skip;

const noopThrottlerStorage = {
  increment: () =>
    Promise.resolve({ totalHits: 0, timeToExpire: 0, isBlocked: false, timeToBlockExpire: 0 }),
};

interface ProductoTest {
  idProducto: number;
  idVariante: number;
  presentaciones: number[];
}

interface OpcionesProducto {
  precio: string;
  stock: number;
  salto?: number;
  minimo?: number;
  presentaciones?: number;
}

describeDb('Carrito HTTP — POST /carrito/items (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let prisma: PrismaService;
  let jwt: JwtService;

  let tokenCliente = '';
  let tokenAdmin = '';
  let tokenEmpleado = '';
  let idCliente = 0;

  let A: ProductoTest;
  let B: ProductoTest;
  let C: ProductoTest;
  let D: ProductoTest;
  let E: ProductoTest;
  let F: ProductoTest;
  let G: ProductoTest;

  const sufijo = Math.floor(Math.random() * 1e8)
    .toString()
    .padStart(8, '0');

  async function crearUsuario(rol: RolUsuario, etiqueta: string): Promise<number> {
    const usuario = await prisma.usuario.create({
      data: {
        nombre: `Items ${etiqueta}`,
        email: `items-${etiqueta}-${sufijo}@example.com`,
        rol,
      },
    });
    return usuario.id_usuario;
  }

  async function crearProducto(
    etiqueta: string,
    opciones: OpcionesProducto,
  ): Promise<ProductoTest> {
    const salto = opciones.salto ?? 1;
    const minimo = opciones.minimo ?? 1;
    const total = opciones.presentaciones ?? 1;

    const categoria = await prisma.categoria.create({
      data: { nombre: `Cat items ${etiqueta} ${sufijo}`, slug: `cat-items-${etiqueta}-${sufijo}` },
    });
    const producto = await prisma.producto.create({
      data: {
        idCategoria: categoria.idCategoria,
        nombre: `Prod items ${etiqueta} ${sufijo}`,
        slug: `prod-items-${etiqueta}-${sufijo}`,
      },
    });
    const productoFull = await prisma.producto.findUniqueOrThrow({
      where: { idProducto: producto.idProducto },
    });

    const presentaciones = await prisma.$transaction(async (tx) => {
      await tx.presentacion.createMany({
        data: Array.from({ length: total }, (_, indice) => ({
          idProducto: producto.idProducto,
          nombre: `P${indice + 1}`,
          unidadesReferencia: 1,
          salto,
          minimo,
          principal: indice === 0,
          orden: indice + 1,
        })),
      });
      const creadas = await tx.presentacion.findMany({
        where: { idProducto: producto.idProducto },
        select: { idPresentacion: true },
        orderBy: { orden: 'asc' },
      });
      await tx.precioPresentacion.createMany({
        data: creadas.map((pres) => ({
          idListaPrecio: productoFull.idListaPrincipal!,
          idPresentacion: pres.idPresentacion,
          precioUnitario: opciones.precio,
        })),
      });
      return creadas.map((pres) => pres.idPresentacion);
    });

    // The product trigger creates the single variant and its inventory row.
    const variante = await prisma.productoVariante.findFirstOrThrow({
      where: { idProducto: producto.idProducto },
      select: { idVariante: true },
    });
    await prisma.producto.update({
      where: { idProducto: producto.idProducto },
      data: { estado: 'Activo' },
    });
    await prisma.inventario.update({
      where: { idVariante: variante.idVariante },
      data: { stockActual: opciones.stock },
    });

    return {
      idProducto: producto.idProducto,
      idVariante: variante.idVariante,
      presentaciones,
    };
  }

  async function limpiarCarrito(idUsuario: number): Promise<void> {
    const carrito = await prisma.carrito.findUnique({ where: { idUsuario } });
    if (carrito) {
      await prisma.carritoDetalle.deleteMany({ where: { idCarrito: carrito.idCarrito } });
    }
  }

  async function carritoDe(idUsuario: number): Promise<{ idCarrito: number; cantidad: number; lineas: number }> {
    const carrito = await prisma.carrito.findUniqueOrThrow({ where: { idUsuario } });
    const lineas = await prisma.carritoDetalle.findMany({
      where: { idCarrito: carrito.idCarrito },
      select: { cantidad: true },
    });
    return {
      idCarrito: carrito.idCarrito,
      lineas: lineas.length,
      cantidad: lineas.reduce((total, linea) => total + linea.cantidad, 0),
    };
  }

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
    prisma = app.get(PrismaService);
    jwt = app.get(JwtService);

    idCliente = await crearUsuario(RolUsuario.CLIENTE, 'cliente');
    const admin = await crearUsuario(RolUsuario.ADMIN, 'admin');
    const empleado = await crearUsuario(RolUsuario.EMPLEADO, 'empleado');

    tokenCliente = jwt.sign({
      sub: idCliente,
      email: `items-cliente-${sufijo}@example.com`,
      role: RolUsuario.CLIENTE,
    });
    tokenAdmin = jwt.sign({
      sub: admin,
      email: `items-admin-${sufijo}@example.com`,
      role: RolUsuario.ADMIN,
    });
    tokenEmpleado = jwt.sign({
      sub: empleado,
      email: `items-empleado-${sufijo}@example.com`,
      role: RolUsuario.EMPLEADO,
    });

    A = await crearProducto('a', { precio: '10.0000', stock: 1000 });
    B = await crearProducto('b', { precio: '5.0000', stock: 1000 });
    C = await crearProducto('c', { precio: '10.0000', stock: 1000 });
    D = await crearProducto('d', { precio: '10.0000', stock: 1000 });
    E = await crearProducto('e', { precio: '10.0000', stock: 1000, salto: 2, minimo: 2 });
    F = await crearProducto('f', {
      precio: '10.0000',
      stock: 1000,
      presentaciones: 51,
    });
    G = await crearProducto('g', { precio: '10.0000', stock: 3 });

    await prisma.producto.update({
      where: { idProducto: C.idProducto },
      data: { estado: 'Inactivo' },
    });

    // D: variant points to a secondary list that has no price for its
    // presentation, so the line must be rejected as "sin precio".
    const secundaria = await prisma.listaPrecio.create({
      data: {
        idProducto: D.idProducto,
        nombre: `Secundaria ${sufijo}`,
        orden: 1,
      },
    });
    await prisma.productoVariante.update({
      where: { idVariante: D.idVariante },
      data: { idListaPrecio: secundaria.idListaPrecio },
    });
  });

  beforeEach(async () => {
    await limpiarCarrito(idCliente);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('sin token => 401', async () => {
    await http
      .post('/carrito/items')
      .send({ idVariante: A.idVariante, idPresentacion: A.presentaciones[0], cantidad: 1 })
      .expect(401);
  });

  it('ADMIN y EMPLEADO => 403', async () => {
    const body = { idVariante: A.idVariante, idPresentacion: A.presentaciones[0], cantidad: 1 };
    await http
      .post('/carrito/items')
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .send(body)
      .expect(403);
    await http
      .post('/carrito/items')
      .set('Authorization', `Bearer ${tokenEmpleado}`)
      .send(body)
      .expect(403);
  });

  it('400: cantidad inválida o campo extra', async () => {
    const base = { idVariante: A.idVariante, idPresentacion: A.presentaciones[0] };
    for (const body of [
      { ...base, cantidad: 0 },
      { ...base, cantidad: -1 },
      { ...base, cantidad: 1.5 },
      { ...base, cantidad: '3' },
      { ...base, cantidad: 1, idUsuario: 1 },
      { idVariante: E.idVariante, idPresentacion: E.presentaciones[0], cantidad: 3 },
      { idVariante: E.idVariante, idPresentacion: E.presentaciones[0], cantidad: 1 },
    ]) {
      await http
        .post('/carrito/items')
        .set('Authorization', `Bearer ${tokenCliente}`)
        .send(body)
        .expect(400);
    }
  });

  it('404: variante o presentación inexistente', async () => {
    await http
      .post('/carrito/items')
      .set('Authorization', `Bearer ${tokenCliente}`)
      .send({ idVariante: 99_999_999, idPresentacion: A.presentaciones[0], cantidad: 1 })
      .expect(404);
    await http
      .post('/carrito/items')
      .set('Authorization', `Bearer ${tokenCliente}`)
      .send({ idVariante: A.idVariante, idPresentacion: 99_999_999, cantidad: 1 })
      .expect(404);
  });

  it('409: producto inactivo, sin precio o variante y presentación de productos distintos', async () => {
    await http
      .post('/carrito/items')
      .set('Authorization', `Bearer ${tokenCliente}`)
      .send({ idVariante: C.idVariante, idPresentacion: C.presentaciones[0], cantidad: 1 })
      .expect(409);
    await http
      .post('/carrito/items')
      .set('Authorization', `Bearer ${tokenCliente}`)
      .send({ idVariante: D.idVariante, idPresentacion: D.presentaciones[0], cantidad: 1 })
      .expect(409);
    await http
      .post('/carrito/items')
      .set('Authorization', `Bearer ${tokenCliente}`)
      .send({ idVariante: A.idVariante, idPresentacion: B.presentaciones[0], cantidad: 1 })
      .expect(409);
  });

  it('200: crea la línea y devuelve el carrito completo; un segundo POST suma', async () => {
    const body = { idVariante: A.idVariante, idPresentacion: A.presentaciones[0], cantidad: 3 };

    const primera = await http
      .post('/carrito/items')
      .set('Authorization', `Bearer ${tokenCliente}`)
      .send(body)
      .expect(200);
    expect(primera.headers['x-ratelimit-limit']).toBe('30');
    expect(primera.body).toMatchObject({
      idCarrito: expect.any(Number),
      lineas: 1,
      unidades: 3,
      total: '30.00',
      items: [
        {
          cantidad: 3,
          disponible: true,
          stockSuficiente: true,
          precioUnitario: '10',
          totalLinea: '30.00',
        },
      ],
    });

    const segunda = await http
      .post('/carrito/items')
      .set('Authorization', `Bearer ${tokenCliente}`)
      .send({ ...body, cantidad: 2 })
      .expect(200);
    expect(segunda.body.lineas).toBe(1);
    expect(segunda.body.unidades).toBe(5);
    expect(segunda.body.items[0].cantidad).toBe(5);
    expect(segunda.body.total).toBe('50.00');

    const estado = await carritoDe(idCliente);
    expect(estado.lineas).toBe(1);
    expect(estado.cantidad).toBe(5);
  });

  it('409: stock insuficiente para la cantidad resultante', async () => {
    await http
      .post('/carrito/items')
      .set('Authorization', `Bearer ${tokenCliente}`)
      .send({ idVariante: A.idVariante, idPresentacion: A.presentaciones[0], cantidad: 1001 })
      .expect(409);
  });

  it('409: tope de 10000 unidades', async () => {
    await http
      .post('/carrito/items')
      .set('Authorization', `Bearer ${tokenCliente}`)
      .send({ idVariante: A.idVariante, idPresentacion: A.presentaciones[0], cantidad: 10_001 })
      .expect(409);
  });

  it('409: tope de 50 líneas', async () => {
    const carrito = await prisma.carrito.upsert({
      where: { idUsuario: idCliente },
      create: { idUsuario: idCliente },
      update: {},
    });
    await prisma.carritoDetalle.createMany({
      data: F.presentaciones.slice(0, 50).map((idPresentacion) => ({
        idCarrito: carrito.idCarrito,
        idVariante: F.idVariante,
        idPresentacion,
        cantidad: 1,
      })),
    });

    await http
      .post('/carrito/items')
      .set('Authorization', `Bearer ${tokenCliente}`)
      .send({
        idVariante: F.idVariante,
        idPresentacion: F.presentaciones[50],
        cantidad: 1,
      })
      .expect(409);

    expect(await prisma.carritoDetalle.count({ where: { idCarrito: carrito.idCarrito } })).toBe(50);
  });

  it('stock corto con catálogo válido sigue sumando al total del GET', async () => {
    await http
      .post('/carrito/items')
      .set('Authorization', `Bearer ${tokenCliente}`)
      .send({ idVariante: G.idVariante, idPresentacion: G.presentaciones[0], cantidad: 3 })
      .expect(200);

    await prisma.inventario.update({
      where: { idVariante: G.idVariante },
      data: { stockActual: 1 },
    });

    const res = await http
      .get('/carrito')
      .set('Authorization', `Bearer ${tokenCliente}`)
      .expect(200);

    expect(res.body.items[0]).toMatchObject({
      cantidad: 3,
      disponible: true,
      stockSuficiente: false,
      totalLinea: '30.00',
    });
    expect(res.body.items[0].motivo).toContain('Stock insuficiente');
    expect(res.body.total).toBe('30.00');
  });

  it('dos POST simultáneos al mismo par: una fila, suma de cantidades, sin P2002 (x3)', async () => {
    const body = { idVariante: A.idVariante, idPresentacion: A.presentaciones[0], cantidad: 2 };

    for (let iteracion = 1; iteracion <= 3; iteracion += 1) {
      const [primera, segunda] = await Promise.all([
        http
          .post('/carrito/items')
          .set('Authorization', `Bearer ${tokenCliente}`)
          .send(body),
        http
          .post('/carrito/items')
          .set('Authorization', `Bearer ${tokenCliente}`)
          .send(body),
      ]);

      expect([primera.status, segunda.status]).toEqual([200, 200]);
      const estado = await carritoDe(idCliente);
      expect(estado.lineas).toBe(1);
      expect(estado.cantidad).toBe(iteracion * 4);
    }
  });

  it('PUT /carrito/items => 404', async () => {
    await http
      .put('/carrito/items')
      .set('Authorization', `Bearer ${tokenCliente}`)
      .send({})
      .expect(404);
  });
});
