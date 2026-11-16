import { type INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { EstadoPedido, Prisma, RolUsuario } from '@prisma/client';
import request from 'supertest';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

/**
 * Integration e2e between the cart and order creation:
 *
 *  1. POST /carrito/items racing POST /pedidos on the same cart.
 *  2. Full flow: register -> cart exists -> add -> read -> patch -> order.
 *  3. An invalid line (deactivated product) rejects the order and keeps the
 *     cart untouched.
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
  idPresentacion: number;
  nombre: string;
  sku: string;
}

describeDb('Carrito + pedidos (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let prisma: PrismaService;
  let jwt: JwtService;

  let tokenCliente = '';
  let idCliente = 0;

  let P1: ProductoTest;
  let P2: ProductoTest;
  let P3: ProductoTest;
  let P4: ProductoTest;
  let INVALIDO: ProductoTest;

  const sufijo = Math.floor(Math.random() * 1e8)
    .toString()
    .padStart(8, '0');
  const datosPedido = { nombreContacto: 'Cliente Carrito', telefonoContacto: '70000000' };

  async function crearProducto(
    etiqueta: string,
    precio: string,
    stock: number,
  ): Promise<ProductoTest> {
    const categoria = await prisma.categoria.create({
      data: {
        nombre: `Cat flow ${etiqueta} ${sufijo}`,
        slug: `cat-flow-${etiqueta}-${sufijo}`,
      },
    });
    const producto = await prisma.producto.create({
      data: {
        idCategoria: categoria.idCategoria,
        nombre: `Prod flow ${etiqueta} ${sufijo}`,
        slug: `prod-flow-${etiqueta}-${sufijo}`,
      },
    });
    const productoFull = await prisma.producto.findUniqueOrThrow({
      where: { idProducto: producto.idProducto },
    });

    const idPresentacion = await prisma.$transaction(async (tx) => {
      const pres = await tx.presentacion.create({
        data: {
          idProducto: producto.idProducto,
          nombre: 'P1',
          unidadesReferencia: 1,
          salto: 1,
          minimo: 1,
          principal: true,
          orden: 1,
        },
        select: { idPresentacion: true },
      });
      await tx.precioPresentacion.create({
        data: {
          idListaPrecio: productoFull.idListaPrincipal!,
          idPresentacion: pres.idPresentacion,
          precioUnitario: precio,
        },
      });
      return pres.idPresentacion;
    });

    // The product trigger creates the single variant and its inventory row.
    const variante = await prisma.productoVariante.findFirstOrThrow({
      where: { idProducto: producto.idProducto },
      select: { idVariante: true, sku: true },
    });
    await prisma.producto.update({
      where: { idProducto: producto.idProducto },
      data: { estado: 'Activo' },
    });
    await prisma.inventario.update({
      where: { idVariante: variante.idVariante },
      data: { stockActual: stock },
    });

    return {
      idProducto: producto.idProducto,
      idVariante: variante.idVariante,
      idPresentacion,
      nombre: producto.nombre,
      sku: variante.sku,
    };
  }

  async function limpiarCarrito(idUsuario: number): Promise<number> {
    const carrito = await prisma.carrito.upsert({
      where: { idUsuario },
      create: { idUsuario },
      update: {},
    });
    await prisma.carritoDetalle.deleteMany({ where: { idCarrito: carrito.idCarrito } });
    return carrito.idCarrito;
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

    const cliente = await prisma.usuario.create({
      data: {
        nombre: `Flow cliente ${sufijo}`,
        email: `flow-cliente-${sufijo}@example.com`,
        rol: RolUsuario.CLIENTE,
      },
      select: { id_usuario: true, email: true, rol: true },
    });
    idCliente = cliente.id_usuario;
    tokenCliente = jwt.sign({
      sub: cliente.id_usuario,
      email: cliente.email,
      role: cliente.rol,
    });

    P1 = await crearProducto('p1', '10.0000', 1000);
    P2 = await crearProducto('p2', '5.0000', 1000);
    P3 = await crearProducto('p3', '10.0000', 1000);
    P4 = await crearProducto('p4', '5.0000', 1000);
    INVALIDO = await crearProducto('invalido', '10.0000', 1000);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('POST /carrito/items vs POST /pedidos: un pedido y la línea nueva ni se pierde ni se duplica (x3)', async () => {
    const idCarrito = await limpiarCarrito(idCliente);

    for (let iteracion = 1; iteracion <= 3; iteracion += 1) {
      await prisma.carritoDetalle.deleteMany({ where: { idCarrito } });
      await prisma.carritoDetalle.create({
        data: {
          idCarrito,
          idVariante: P1.idVariante,
          idPresentacion: P1.idPresentacion,
          cantidad: 2,
        },
      });
      const pedidosAntes = await prisma.pedido.count({ where: { idUsuario: idCliente } });

      const [items, pedido] = await Promise.all([
        http
          .post('/carrito/items')
          .set('Authorization', `Bearer ${tokenCliente}`)
          .send({ idVariante: P2.idVariante, idPresentacion: P2.idPresentacion, cantidad: 1 }),
        http
          .post('/pedidos')
          .set('Authorization', `Bearer ${tokenCliente}`)
          .send(datosPedido),
      ]);

      expect(items.status).toBe(200);
      expect(pedido.status).toBe(201);
      // Exactly one order per iteration, never an error.
      expect(await prisma.pedido.count({ where: { idUsuario: idCliente } })).toBe(
        pedidosAntes + 1,
      );

      const ultimo = await prisma.pedido.findFirstOrThrow({
        where: { idUsuario: idCliente },
        orderBy: { idPedido: 'desc' },
        include: { items: true },
      });
      const lineasCarrito = await prisma.carritoDetalle.findMany({ where: { idCarrito } });

      // The racing line is either in the order or still in the cart, exactly once.
      const p2EnPedido = ultimo.items.filter((item) => item.idVariante === P2.idVariante);
      const p2EnCarrito = lineasCarrito.filter((item) => item.idVariante === P2.idVariante);
      const apariciones = [...p2EnPedido, ...p2EnCarrito];
      expect(apariciones).toHaveLength(1);
      expect(apariciones[0].cantidad).toBe(1);

      // The pre-existing line always ends up in the order, never duplicated.
      const p1EnPedido = ultimo.items.filter((item) => item.idVariante === P1.idVariante);
      expect(p1EnPedido).toHaveLength(1);
      expect(p1EnPedido[0].cantidad).toBe(2);
      expect(lineasCarrito.filter((item) => item.idVariante === P1.idVariante)).toHaveLength(0);

      const suma = ultimo.items.reduce(
        (total, item) => total.plus(item.totalLinea),
        new Prisma.Decimal(0),
      );
      expect(ultimo.total.toFixed(2)).toBe(suma.toFixed(2));
    }
  });

  it('flujo completo: registro, carrito, pedido con snapshots, carrito vacío', async () => {
    const email = `flow-nuevo-${sufijo}@example.com`;
    const registro = await http
      .post('/auth/register')
      .send({
        nombre: 'Flow Nuevo',
        email,
        telefono: `+591${sufijo}`,
        password: 'Password1',
      })
      .expect(201);

    const token = registro.body.accessToken as string;
    const idNuevo = registro.body.usuario.id_usuario as number;

    const inicial = await http
      .get('/carrito')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const idCarrito = inicial.body.idCarrito as number;
    expect(idCarrito).toEqual(expect.any(Number));
    expect(inicial.body).toMatchObject({ lineas: 0, unidades: 0, items: [], total: '0.00' });

    await http
      .post('/carrito/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ idVariante: P3.idVariante, idPresentacion: P3.idPresentacion, cantidad: 2 })
      .expect(200);
    const segunda = await http
      .post('/carrito/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ idVariante: P4.idVariante, idPresentacion: P4.idPresentacion, cantidad: 3 })
      .expect(200);

    const idLineaP3 = (
      segunda.body.items as { idDetalle: number; variante: { idVariante: number } }[]
    ).find((item) => item.variante.idVariante === P3.idVariante)!.idDetalle;

    const leido = await http
      .get('/carrito')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(leido.body).toMatchObject({ idCarrito, lineas: 2, unidades: 5, total: '35.00' });

    const actualizado = await http
      .patch(`/carrito/items/${idLineaP3}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ cantidad: 4 })
      .expect(200);
    expect(actualizado.body).toMatchObject({ lineas: 2, unidades: 7, total: '55.00' });

    const pedido = await http
      .post('/pedidos')
      .set('Authorization', `Bearer ${token}`)
      .send({ nombreContacto: 'Flow Nuevo', telefonoContacto: '70000001' })
      .expect(201);

    expect(pedido.body).toMatchObject({ estado: EstadoPedido.PENDIENTE });
    expect(Number(pedido.body.total)).toBe(55);
    expect(pedido.body.items).toHaveLength(2);

    const itemP3 = (pedido.body.items as Record<string, unknown>[]).find(
      (item) => item.idVariante === P3.idVariante,
    )!;
    expect(itemP3).toMatchObject({
      cantidad: 4,
      presentacionNombre: 'P1',
      nombreProductoSnapshot: P3.nombre,
      skuSnapshot: P3.sku,
      saltoUsado: 1,
      minimoUsado: 1,
    });
    expect(Number(itemP3.precioUnitario)).toBe(10);
    expect(Number(itemP3.totalLinea)).toBe(40);

    const vacio = await http
      .get('/carrito')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(vacio.body).toMatchObject({ idCarrito, lineas: 0, unidades: 0, items: [], total: '0.00' });

    expect(await prisma.pedido.count({ where: { idUsuario: idNuevo } })).toBe(1);
    expect(await prisma.carrito.count({ where: { idUsuario: idNuevo } })).toBe(1);
  });

  it('pedido con línea inválida (producto desactivado) => 409 y el carrito intacto', async () => {
    const idCarrito = await limpiarCarrito(idCliente);
    await prisma.carritoDetalle.create({
      data: {
        idCarrito,
        idVariante: INVALIDO.idVariante,
        idPresentacion: INVALIDO.idPresentacion,
        cantidad: 2,
      },
    });
    await prisma.producto.update({
      where: { idProducto: INVALIDO.idProducto },
      data: { estado: 'Inactivo' },
    });

    const pedidosAntes = await prisma.pedido.count({ where: { idUsuario: idCliente } });

    await http
      .post('/pedidos')
      .set('Authorization', `Bearer ${tokenCliente}`)
      .send(datosPedido)
      .expect(409);

    expect(await prisma.pedido.count({ where: { idUsuario: idCliente } })).toBe(pedidosAntes);
    const lineas = await prisma.carritoDetalle.findMany({ where: { idCarrito } });
    expect(lineas).toHaveLength(1);
    expect(lineas[0]).toMatchObject({ idVariante: INVALIDO.idVariante, cantidad: 2 });
  });
});
