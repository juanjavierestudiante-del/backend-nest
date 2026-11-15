import { type INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { RolUsuario } from '@prisma/client';
import request from 'supertest';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

/**
 * HTTP e2e for PATCH /carrito/items/:idDetalle. The quantity is absolute, the
 * line must belong to the caller's cart, and two concurrent PATCHes must
 * serialize on the cart row so the final quantity is one of the two.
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
}

describeDb('Carrito HTTP — PATCH /carrito/items/:idDetalle (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let prisma: PrismaService;
  let jwt: JwtService;

  let tokenCliente = '';
  let tokenAdmin = '';
  let tokenEmpleado = '';
  let idCliente = 0;
  let idOtro = 0;

  let A: ProductoTest;
  let INACTIVO: ProductoTest;
  let SIN_PRECIO: ProductoTest;
  let STOCK_CORTO: ProductoTest;
  let TOPE: ProductoTest;
  let SALTO: ProductoTest;

  const sufijo = Math.floor(Math.random() * 1e8)
    .toString()
    .padStart(8, '0');

  async function crearUsuario(rol: RolUsuario, etiqueta: string): Promise<number> {
    const usuario = await prisma.usuario.create({
      data: {
        nombre: `Patch ${etiqueta}`,
        email: `patch-${etiqueta}-${sufijo}@example.com`,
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

    const categoria = await prisma.categoria.create({
      data: { nombre: `Cat patch ${etiqueta} ${sufijo}`, slug: `cat-patch-${etiqueta}-${sufijo}` },
    });
    const producto = await prisma.producto.create({
      data: {
        idCategoria: categoria.idCategoria,
        nombre: `Prod patch ${etiqueta} ${sufijo}`,
        slug: `prod-patch-${etiqueta}-${sufijo}`,
      },
    });
    const productoFull = await prisma.producto.findUniqueOrThrow({
      where: { idProducto: producto.idProducto },
    });

    const presentaciones = await prisma.$transaction(async (tx) => {
      await tx.presentacion.create({
        data: {
          idProducto: producto.idProducto,
          nombre: 'P1',
          unidadesReferencia: 1,
          salto,
          minimo,
          principal: true,
          orden: 1,
        },
      });
      const creadas = await tx.presentacion.findMany({
        where: { idProducto: producto.idProducto },
        select: { idPresentacion: true },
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

  async function crearLinea(
    idUsuario: number,
    producto: ProductoTest,
    cantidad: number,
  ): Promise<number> {
    const carrito = await prisma.carrito.upsert({
      where: { idUsuario },
      create: { idUsuario },
      update: {},
    });
    const linea = await prisma.carritoDetalle.create({
      data: {
        idCarrito: carrito.idCarrito,
        idVariante: producto.idVariante,
        idPresentacion: producto.presentaciones[0],
        cantidad,
      },
      select: { idDetalle: true },
    });
    return linea.idDetalle;
  }

  async function limpiarCarrito(idUsuario: number): Promise<void> {
    const carrito = await prisma.carrito.findUnique({ where: { idUsuario } });
    if (carrito) {
      await prisma.carritoDetalle.deleteMany({ where: { idCarrito: carrito.idCarrito } });
    }
  }

  async function cantidadDe(idDetalle: number): Promise<number> {
    const linea = await prisma.carritoDetalle.findUniqueOrThrow({
      where: { idDetalle },
      select: { cantidad: true },
    });
    return linea.cantidad;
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
    idOtro = await crearUsuario(RolUsuario.CLIENTE, 'otro');
    const admin = await crearUsuario(RolUsuario.ADMIN, 'admin');
    const empleado = await crearUsuario(RolUsuario.EMPLEADO, 'empleado');

    tokenCliente = jwt.sign({
      sub: idCliente,
      email: `patch-cliente-${sufijo}@example.com`,
      role: RolUsuario.CLIENTE,
    });
    tokenAdmin = jwt.sign({
      sub: admin,
      email: `patch-admin-${sufijo}@example.com`,
      role: RolUsuario.ADMIN,
    });
    tokenEmpleado = jwt.sign({
      sub: empleado,
      email: `patch-empleado-${sufijo}@example.com`,
      role: RolUsuario.EMPLEADO,
    });

    A = await crearProducto('a', { precio: '10.0000', stock: 1000 });
    INACTIVO = await crearProducto('inactivo', { precio: '10.0000', stock: 1000 });
    SIN_PRECIO = await crearProducto('sin-precio', { precio: '10.0000', stock: 1000 });
    STOCK_CORTO = await crearProducto('stock-corto', { precio: '10.0000', stock: 5 });
    TOPE = await crearProducto('tope', { precio: '10.0000', stock: 20_000 });
    SALTO = await crearProducto('salto', { precio: '10.0000', stock: 1000, salto: 2, minimo: 2 });

    await prisma.producto.update({
      where: { idProducto: INACTIVO.idProducto },
      data: { estado: 'Inactivo' },
    });

    // SIN_PRECIO: variant points to a secondary list without a price row.
    const secundaria = await prisma.listaPrecio.create({
      data: {
        idProducto: SIN_PRECIO.idProducto,
        nombre: `Secundaria patch ${sufijo}`,
        orden: 1,
      },
    });
    await prisma.productoVariante.update({
      where: { idVariante: SIN_PRECIO.idVariante },
      data: { idListaPrecio: secundaria.idListaPrecio },
    });
  });

  beforeEach(async () => {
    await limpiarCarrito(idCliente);
    await limpiarCarrito(idOtro);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('sin token => 401', async () => {
    await http.patch('/carrito/items/1').send({ cantidad: 2 }).expect(401);
  });

  it('ADMIN y EMPLEADO => 403', async () => {
    await http
      .patch('/carrito/items/1')
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ cantidad: 2 })
      .expect(403);
    await http
      .patch('/carrito/items/1')
      .set('Authorization', `Bearer ${tokenEmpleado}`)
      .send({ cantidad: 2 })
      .expect(403);
  });

  it('400: idDetalle no numérico, cantidad inválida o campo extra', async () => {
    const idDetalle = await crearLinea(idCliente, A, 2);

    await http
      .patch('/carrito/items/abc')
      .set('Authorization', `Bearer ${tokenCliente}`)
      .send({ cantidad: 3 })
      .expect(400);

    for (const body of [
      {},
      { cantidad: 0 },
      { cantidad: -1 },
      { cantidad: 1.5 },
      { cantidad: '3' },
      { cantidad: 2, idVariante: 1 },
      { cantidad: 3 },
    ]) {
      const id = body.cantidad === 3 ? await crearLinea(idCliente, SALTO, 2) : idDetalle;
      await http
        .patch(`/carrito/items/${id}`)
        .set('Authorization', `Bearer ${tokenCliente}`)
        .send(body)
        .expect(400);
    }

    expect(await cantidadDe(idDetalle)).toBe(2);
  });

  it('404: línea inexistente o de otro cliente', async () => {
    await http
      .patch('/carrito/items/99999999')
      .set('Authorization', `Bearer ${tokenCliente}`)
      .send({ cantidad: 2 })
      .expect(404);

    const ajena = await crearLinea(idOtro, A, 7);
    await http
      .patch(`/carrito/items/${ajena}`)
      .set('Authorization', `Bearer ${tokenCliente}`)
      .send({ cantidad: 2 })
      .expect(404);

    expect(await cantidadDe(ajena)).toBe(7);
  });

  it('409: producto inactivo', async () => {
    const idDetalle = await crearLinea(idCliente, INACTIVO, 2);

    await http
      .patch(`/carrito/items/${idDetalle}`)
      .set('Authorization', `Bearer ${tokenCliente}`)
      .send({ cantidad: 3 })
      .expect(409);
  });

  it('409: línea sin precio activo', async () => {
    const idDetalle = await crearLinea(idCliente, SIN_PRECIO, 2);

    await http
      .patch(`/carrito/items/${idDetalle}`)
      .set('Authorization', `Bearer ${tokenCliente}`)
      .send({ cantidad: 3 })
      .expect(409);
  });

  it('409: stock insuficiente para la cantidad nueva', async () => {
    const idDetalle = await crearLinea(idCliente, STOCK_CORTO, 1);

    await http
      .patch(`/carrito/items/${idDetalle}`)
      .set('Authorization', `Bearer ${tokenCliente}`)
      .send({ cantidad: 6 })
      .expect(409);

    expect(await cantidadDe(idDetalle)).toBe(1);
  });

  it('409: tope de 10000 unidades', async () => {
    const idDetalle = await crearLinea(idCliente, TOPE, 1);

    await http
      .patch(`/carrito/items/${idDetalle}`)
      .set('Authorization', `Bearer ${tokenCliente}`)
      .send({ cantidad: 10_001 })
      .expect(409);

    expect(await cantidadDe(idDetalle)).toBe(1);
  });

  it('200: reemplaza la cantidad (no suma) y devuelve el carrito completo', async () => {
    const idDetalle = await crearLinea(idCliente, A, 7);

    const primera = await http
      .patch(`/carrito/items/${idDetalle}`)
      .set('Authorization', `Bearer ${tokenCliente}`)
      .send({ cantidad: 5 })
      .expect(200);

    expect(primera.headers['x-ratelimit-limit']).toBe('60');
    expect(primera.body).toMatchObject({
      lineas: 1,
      unidades: 5,
      total: '50.00',
      items: [
        {
          idDetalle,
          cantidad: 5,
          disponible: true,
          stockSuficiente: true,
          totalLinea: '50.00',
        },
      ],
    });
    expect(await cantidadDe(idDetalle)).toBe(5);

    const segunda = await http
      .patch(`/carrito/items/${idDetalle}`)
      .set('Authorization', `Bearer ${tokenCliente}`)
      .send({ cantidad: 2 })
      .expect(200);
    expect(segunda.body.unidades).toBe(2);
    expect(segunda.body.total).toBe('20.00');
    expect(await cantidadDe(idDetalle)).toBe(2);
  });

  it('dos PATCH simultáneos a la misma línea: la cantidad final es una de las dos (x3)', async () => {
    const idDetalle = await crearLinea(idCliente, A, 1);

    for (let iteracion = 1; iteracion <= 3; iteracion += 1) {
      await prisma.carritoDetalle.update({
        where: { idDetalle },
        data: { cantidad: 1 },
      });

      const [primera, segunda] = await Promise.all([
        http
          .patch(`/carrito/items/${idDetalle}`)
          .set('Authorization', `Bearer ${tokenCliente}`)
          .send({ cantidad: 3 }),
        http
          .patch(`/carrito/items/${idDetalle}`)
          .set('Authorization', `Bearer ${tokenCliente}`)
          .send({ cantidad: 7 }),
      ]);

      expect([primera.status, segunda.status]).toEqual([200, 200]);
      expect([3, 7]).toContain(await cantidadDe(idDetalle));
    }
  });

  it('PUT /carrito/items/:idDetalle => 404', async () => {
    const idDetalle = await crearLinea(idCliente, A, 2);

    await http
      .put(`/carrito/items/${idDetalle}`)
      .set('Authorization', `Bearer ${tokenCliente}`)
      .send({ cantidad: 3 })
      .expect(404);
  });
});
