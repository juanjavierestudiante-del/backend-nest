import { type INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { RolUsuario } from '@prisma/client';
import request from 'supertest';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

/**
 * HTTP e2e for DELETE /carrito/items/:idDetalle and DELETE /carrito. These are
 * the only hard deletes in the API: they remove carrito_detalle rows only and
 * never the carrito row. Both must serialize against other cart writes.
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
}

describeDb('Carrito HTTP — DELETE (e2e)', () => {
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
  let B: ProductoTest;

  const sufijo = Math.floor(Math.random() * 1e8)
    .toString()
    .padStart(8, '0');

  async function crearUsuario(rol: RolUsuario, etiqueta: string): Promise<number> {
    const usuario = await prisma.usuario.create({
      data: {
        nombre: `Delete ${etiqueta}`,
        email: `delete-${etiqueta}-${sufijo}@example.com`,
        rol,
      },
    });
    return usuario.id_usuario;
  }

  async function crearProducto(etiqueta: string, precio: string, stock: number): Promise<ProductoTest> {
    const categoria = await prisma.categoria.create({
      data: { nombre: `Cat delete ${etiqueta} ${sufijo}`, slug: `cat-delete-${etiqueta}-${sufijo}` },
    });
    const producto = await prisma.producto.create({
      data: {
        idCategoria: categoria.idCategoria,
        nombre: `Prod delete ${etiqueta} ${sufijo}`,
        slug: `prod-delete-${etiqueta}-${sufijo}`,
      },
    });
    const productoFull = await prisma.producto.findUniqueOrThrow({
      where: { idProducto: producto.idProducto },
    });

    const idPresentacion = await prisma.$transaction(async (tx) => {
      const presentacion = await tx.presentacion.create({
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
          idPresentacion: presentacion.idPresentacion,
          precioUnitario: precio,
        },
      });
      return presentacion.idPresentacion;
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
      data: { stockActual: stock },
    });

    return {
      idProducto: producto.idProducto,
      idVariante: variante.idVariante,
      idPresentacion,
    };
  }

  async function crearLinea(idUsuario: number, producto: ProductoTest, cantidad = 2): Promise<number> {
    const carrito = await prisma.carrito.upsert({
      where: { idUsuario },
      create: { idUsuario },
      update: {},
    });
    const linea = await prisma.carritoDetalle.create({
      data: {
        idCarrito: carrito.idCarrito,
        idVariante: producto.idVariante,
        idPresentacion: producto.idPresentacion,
        cantidad,
      },
      select: { idDetalle: true },
    });
    return linea.idDetalle;
  }

  async function carritoDe(idUsuario: number): Promise<{ idCarrito: number; lineas: number }> {
    const carrito = await prisma.carrito.findUniqueOrThrow({ where: { idUsuario } });
    const lineas = await prisma.carritoDetalle.count({ where: { idCarrito: carrito.idCarrito } });
    return { idCarrito: carrito.idCarrito, lineas };
  }

  async function limpiarCarrito(idUsuario: number): Promise<void> {
    const carrito = await prisma.carrito.findUnique({ where: { idUsuario } });
    if (carrito) {
      await prisma.carritoDetalle.deleteMany({ where: { idCarrito: carrito.idCarrito } });
    }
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
      email: `delete-cliente-${sufijo}@example.com`,
      role: RolUsuario.CLIENTE,
    });
    tokenAdmin = jwt.sign({
      sub: admin,
      email: `delete-admin-${sufijo}@example.com`,
      role: RolUsuario.ADMIN,
    });
    tokenEmpleado = jwt.sign({
      sub: empleado,
      email: `delete-empleado-${sufijo}@example.com`,
      role: RolUsuario.EMPLEADO,
    });

    A = await crearProducto('a', '10.0000', 1000);
    B = await crearProducto('b', '5.0000', 1000);
  });

  beforeEach(async () => {
    await limpiarCarrito(idCliente);
    await limpiarCarrito(idOtro);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('sin token => 401 en ambos endpoints', async () => {
    await http.delete('/carrito/items/1').expect(401);
    await http.delete('/carrito').expect(401);
  });

  it('ADMIN y EMPLEADO => 403 en ambos endpoints', async () => {
    for (const token of [tokenAdmin, tokenEmpleado]) {
      await http.delete('/carrito/items/1').set('Authorization', `Bearer ${token}`).expect(403);
      await http.delete('/carrito').set('Authorization', `Bearer ${token}`).expect(403);
    }
  });

  it('400: idDetalle no numérico', async () => {
    await http
      .delete('/carrito/items/abc')
      .set('Authorization', `Bearer ${tokenCliente}`)
      .expect(400);
  });

  it('404: línea inexistente o de otro cliente', async () => {
    await http
      .delete('/carrito/items/99999999')
      .set('Authorization', `Bearer ${tokenCliente}`)
      .expect(404);

    const ajena = await crearLinea(idOtro, A, 7);
    await http
      .delete(`/carrito/items/${ajena}`)
      .set('Authorization', `Bearer ${tokenCliente}`)
      .expect(404);

    const sigue = await prisma.carritoDetalle.findUnique({ where: { idDetalle: ajena } });
    expect(sigue?.cantidad).toBe(7);
  });

  it('200: borra solo la línea indicada y conserva la fila carrito y las demás líneas', async () => {
    const idA = await crearLinea(idCliente, A, 3);
    await crearLinea(idCliente, B, 4);

    const antes = await carritoDe(idCliente);
    expect(antes.lineas).toBe(2);

    const res = await http
      .delete(`/carrito/items/${idA}`)
      .set('Authorization', `Bearer ${tokenCliente}`)
      .expect(200);

    expect(res.headers['x-ratelimit-limit']).toBe('60');
    expect(res.body).toMatchObject({ lineas: 1, unidades: 4, total: '20.00' });
    expect(res.body.idCarrito).toBe(antes.idCarrito);
    expect(res.body.items[0]).toMatchObject({ cantidad: 4 });

    const despues = await carritoDe(idCliente);
    expect(despues.idCarrito).toBe(antes.idCarrito);
    expect(despues.lineas).toBe(1);
    expect(await prisma.carritoDetalle.findUnique({ where: { idDetalle: idA } })).toBeNull();
  });

  it('DELETE /carrito: vacía todas las líneas y conserva la fila carrito', async () => {
    await crearLinea(idCliente, A, 3);
    await crearLinea(idCliente, B, 4);
    const antes = await carritoDe(idCliente);

    const res = await http
      .delete('/carrito')
      .set('Authorization', `Bearer ${tokenCliente}`)
      .expect(200);

    expect(res.headers['x-ratelimit-limit']).toBe('10');
    expect(res.body).toMatchObject({
      idCarrito: antes.idCarrito,
      lineas: 0,
      unidades: 0,
      total: '0.00',
      items: [],
    });

    const despues = await carritoDe(idCliente);
    expect(despues.idCarrito).toBe(antes.idCarrito);
    expect(despues.lineas).toBe(0);
    expect(await prisma.carrito.count({ where: { idUsuario: idCliente } })).toBe(1);
  });

  it('DELETE /carrito es idempotente, también para un usuario sin carrito previo', async () => {
    const primera = await http
      .delete('/carrito')
      .set('Authorization', `Bearer ${tokenCliente}`)
      .expect(200);
    expect(primera.body).toMatchObject({ lineas: 0, items: [], total: '0.00' });

    const segunda = await http
      .delete('/carrito')
      .set('Authorization', `Bearer ${tokenCliente}`)
      .expect(200);
    expect(segunda.body).toMatchObject({ lineas: 0, items: [], total: '0.00' });

    // The cart row survives even when the first call had to create it.
    expect(await prisma.carrito.count({ where: { idUsuario: idCliente } })).toBe(1);

    const leido = await http
      .get('/carrito')
      .set('Authorization', `Bearer ${tokenCliente}`)
      .expect(200);
    expect(leido.body).toMatchObject({ lineas: 0, items: [], total: '0.00' });
    expect(leido.body.idCarrito).not.toBeNull();
  });

  it('DELETE vs PATCH simultáneos sobre la misma línea: una gana, sin huérfanos (x3)', async () => {
    const carrito = await prisma.carrito.upsert({
      where: { idUsuario: idCliente },
      create: { idUsuario: idCliente },
      update: {},
    });

    for (let iteracion = 1; iteracion <= 3; iteracion += 1) {
      await limpiarCarrito(idCliente);
      const idDetalle = await crearLinea(idCliente, A, 1);

      const [borrado, actualizado] = await Promise.all([
        http
          .delete(`/carrito/items/${idDetalle}`)
          .set('Authorization', `Bearer ${tokenCliente}`),
        http
          .patch(`/carrito/items/${idDetalle}`)
          .set('Authorization', `Bearer ${tokenCliente}`)
          .send({ cantidad: 5 }),
      ]);

      expect(borrado.status).toBe(200);
      expect([200, 404]).toContain(actualizado.status);

      const lineas = await prisma.carritoDetalle.findMany({
        where: { idCarrito: carrito.idCarrito },
      });
      expect(lineas.length).toBeLessThanOrEqual(1);
      if (lineas.length === 1) {
        expect(lineas[0].idDetalle).toBe(idDetalle);
        expect(lineas[0].cantidad).toBe(5);
      }

      // No orphan lines and the cart row is still there.
      expect(await prisma.carrito.count({ where: { idCarrito: carrito.idCarrito } })).toBe(1);
    }
  });

  it('DELETE /carrito vs POST simultáneos: estado final 0 o 1 línea, nunca 500 (x3)', async () => {
    for (let iteracion = 1; iteracion <= 3; iteracion += 1) {
      await limpiarCarrito(idCliente);

      const [vaciado, agregado] = await Promise.all([
        http.delete('/carrito').set('Authorization', `Bearer ${tokenCliente}`),
        http
          .post('/carrito/items')
          .set('Authorization', `Bearer ${tokenCliente}`)
          .send({ idVariante: A.idVariante, idPresentacion: A.idPresentacion, cantidad: 1 }),
      ]);

      expect([vaciado.status, agregado.status]).toEqual([200, 200]);

      const carrito = await prisma.carrito.findUniqueOrThrow({
        where: { idUsuario: idCliente },
      });
      const lineas = await prisma.carritoDetalle.count({
        where: { idCarrito: carrito.idCarrito },
      });
      expect([0, 1]).toContain(lineas);
    }
  });

  it('PUT sobre las rutas DELETE => 404', async () => {
    await http
      .put('/carrito')
      .set('Authorization', `Bearer ${tokenCliente}`)
      .send({})
      .expect(404);
    await http
      .put('/carrito/items/1')
      .set('Authorization', `Bearer ${tokenCliente}`)
      .send({})
      .expect(404);
  });
});
