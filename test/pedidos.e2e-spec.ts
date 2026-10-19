import { type INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { EstadoPedido, Prisma, RolUsuario } from '@prisma/client';
import request from 'supertest';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

/**
 * HTTP e2e for the order reads. Boots the real AppModule with configureApp so
 * the global JwtAuthGuard, ValidationPipe (ParseIntPipe/limit max) and DTO
 * shaping are exercised exactly as in production.
 *
 *   TEST_DATABASE_URL="postgresql://…@…-pooler.…/neondb?sslmode=require" \
 *     pnpm test:e2e
 *
 * Creates users and orders on a throwaway Neon branch. Without
 * TEST_DATABASE_URL the suite is skipped.
 */
const TEST_URL = process.env.TEST_DATABASE_URL;
const describeDb = TEST_URL ? describe : describe.skip;

// Never blocks: this suite makes several requests and must not throttle itself.
const noopThrottlerStorage = {
  increment: () =>
    Promise.resolve({ totalHits: 0, timeToExpire: 0, isBlocked: false, timeToBlockExpire: 0 }),
};

describeDb('Pedidos HTTP — lecturas con propiedad (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let prisma: PrismaService;
  let jwt: JwtService;

  const sufijo = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const JWT_SECRET = `e2e-secret-${sufijo}`;

  let tokenClienteA = '';
  let tokenClienteB = '';
  let tokenAdmin = '';
  let tokenEmpleado = '';

  let clienteA: { id_usuario: number; email: string; rol: RolUsuario };
  let clienteB: { id_usuario: number; email: string; rol: RolUsuario };
  let admin: { id_usuario: number; email: string; rol: RolUsuario };
  let empleado: { id_usuario: number; email: string; rol: RolUsuario };

  const pedidosA: number[] = [];
  let pedidoB = 0;

  const PRECIO_UNIDAD = '10.0000';
  let presentacionId = 0;
  let presentacionSaltoId = 0;
  let varianteId = 0;

  async function crearUsuario(nombre: string, rol: RolUsuario) {
    return prisma.usuario.create({
      data: {
        nombre: `${nombre} ${sufijo}`,
        email: `${nombre.toLowerCase()}-${sufijo}@example.com`,
        rol,
      },
      select: { id_usuario: true, email: true, rol: true },
    });
  }

  function crearPedido(
    idUsuario: number,
    extra: Partial<Prisma.PedidoUncheckedCreateInput> = {},
  ) {
    return prisma.pedido.create({
      data: {
        idUsuario,
        total: '0.00',
        nombreContacto: 'Contacto',
        telefonoContacto: '70000000',
        ...extra,
      },
      select: { idPedido: true },
    });
  }

  async function ponerEnCarrito(
    idUsuario: number,
    items: { idVariante: number; idPresentacion: number; cantidad: number }[],
  ) {
    const carrito = await prisma.carrito.upsert({
      where: { idUsuario },
      create: { idUsuario },
      update: {},
    });
    for (const item of items) {
      await prisma.carritoDetalle.create({
        data: {
          idCarrito: carrito.idCarrito,
          idVariante: item.idVariante,
          idPresentacion: item.idPresentacion,
          cantidad: item.cantidad,
        },
      });
    }
    return carrito.idCarrito;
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

    clienteA = await crearUsuario('ClienteA', RolUsuario.CLIENTE);
    clienteB = await crearUsuario('ClienteB', RolUsuario.CLIENTE);
    admin = await crearUsuario('Admin', RolUsuario.ADMIN);
    empleado = await crearUsuario('Empleado', RolUsuario.EMPLEADO);

    pedidosA.push((await crearPedido(clienteA.id_usuario)).idPedido);
    pedidosA.push((await crearPedido(clienteA.id_usuario)).idPedido);
    // Confirmed order owned by B and confirmed by the admin. The write path
    // itself is covered by pedidos.integracion-spec.ts; here we only need the
    // resulting state to assert what the read endpoint exposes.
    pedidoB = (
      await crearPedido(clienteB.id_usuario, {
        estado: EstadoPedido.CONFIRMADO,
        idUsuarioConfirmo: admin.id_usuario,
        fechaConfirmacion: new Date(),
      })
    ).idPedido;

    // Minimal active catalog for the POST /pedidos test: one category, one
    // product (activates once it has an active presentation + price), one
    // presentation, one price and one variant (its inventory row is created by
    // trigger; stock is irrelevant here because creating an order never
    // touches stock).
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
    // id_lista_principal is set by an AFTER INSERT trigger: re-read the row.
    const productoFull = await prisma.producto.findUniqueOrThrow({
      where: { idProducto: producto.idProducto },
    });
    const presentaciones = await prisma.$transaction(async (tx) => {
      // The "principal list must price every active presentation" constraint
      // trigger is deferred inside the transaction, so past and price are
      // created together.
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
          precioUnitario: PRECIO_UNIDAD,
        },
      });
      // Non-principal presentation with a step > 1, used to exercise the
      // step/minimum validation on order creation.
      const presSalto = await tx.presentacion.create({
        data: {
          idProducto: producto.idProducto,
          nombre: 'Par',
          unidadesReferencia: 2,
          salto: 2,
          minimo: 2,
          principal: false,
        },
      });
      await tx.precioPresentacion.create({
        data: {
          idListaPrecio: productoFull.idListaPrincipal!,
          idPresentacion: presSalto.idPresentacion,
          precioUnitario: PRECIO_UNIDAD,
        },
      });
      return { pres, presSalto };
    });
    presentacionId = presentaciones.pres.idPresentacion;
    presentacionSaltoId = presentaciones.presSalto.idPresentacion;
    // The product trigger already created the single variant (and its
    // inventory) because it has no principal attribute; reuse it.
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

    tokenClienteA = jwt.sign({
      sub: clienteA.id_usuario,
      email: clienteA.email,
      role: clienteA.rol,
    });
    tokenClienteB = jwt.sign({
      sub: clienteB.id_usuario,
      email: clienteB.email,
      role: clienteB.rol,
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

  it('sin token responde 401 en /pedidos/mios y /pedidos/:id', async () => {
    await http.get('/pedidos/mios').expect(401);
    await http.get(`/pedidos/${pedidosA[0]}`).expect(401);
  });

  it('CLIENTE A ve solo sus pedidos, con meta {page, limit, total}', async () => {
    const res = await http
      .get('/pedidos/mios')
      .set('Authorization', `Bearer ${tokenClienteA}`)
      .expect(200);

    expect(res.body.meta).toEqual({ page: 1, limit: 20, total: 2 });
    expect(res.body.data.map((p: { idPedido: number }) => p.idPedido).sort()).toEqual(
      [...pedidosA].sort(),
    );
    expect(JSON.stringify(res.body)).not.toContain(clienteB.email);
  });

  it('CLIENTE A lee su pedido: 200 e idUsuarioConfirmo null', async () => {
    const res = await http
      .get(`/pedidos/${pedidosA[0]}`)
      .set('Authorization', `Bearer ${tokenClienteA}`)
      .expect(200);

    expect(res.body.idPedido).toBe(pedidosA[0]);
    expect(res.body.idUsuarioConfirmo).toBeNull();
  });

  it('CLIENTE A recibe 404 por un pedido de B', async () => {
    await http
      .get(`/pedidos/${pedidoB}`)
      .set('Authorization', `Bearer ${tokenClienteA}`)
      .expect(404);
  });

  it('id inexistente => 404; id no numérico => 400', async () => {
    await http
      .get('/pedidos/99999999')
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .expect(404);
    await http.get('/pedidos/abc').set('Authorization', `Bearer ${tokenAdmin}`).expect(400);
  });

  it('ADMIN lee el pedido de B: 200 con idUsuarioConfirmo visible', async () => {
    const res = await http
      .get(`/pedidos/${pedidoB}`)
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .expect(200);

    expect(res.body.estado).toBe('CONFIRMADO');
    expect(res.body.idUsuarioConfirmo).toBe(admin.id_usuario);
  });

  it('limit=1000 responde 400 (máximo 50)', async () => {
    await http
      .get('/pedidos/mios?limit=1000')
      .set('Authorization', `Bearer ${tokenClienteA}`)
      .expect(400);
  });

  it('las respuestas no incluyen password ni datos de otro usuario', async () => {
    const lista = await http
      .get('/pedidos/mios')
      .set('Authorization', `Bearer ${tokenClienteA}`)
      .expect(200);
    const detalle = await http
      .get(`/pedidos/${pedidosA[0]}`)
      .set('Authorization', `Bearer ${tokenClienteA}`)
      .expect(200);

    for (const body of [JSON.stringify(lista.body), JSON.stringify(detalle.body)]) {
      expect(body).not.toContain('password');
      expect(body).not.toContain('passwordHash');
      expect(body).not.toContain(clienteB.email);
      expect(body).not.toContain(tokenClienteB);
    }
  });

  // ---- POST /pedidos ----
  const datosPedido = { nombreContacto: 'Cliente Test', telefonoContacto: '70000000' };

  it('POST /pedidos sin token => 401', async () => {
    await http.post('/pedidos').send(datosPedido).expect(401);
  });

  it('POST /pedidos como ADMIN o EMPLEADO => 403', async () => {
    await http
      .post('/pedidos')
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .send(datosPedido)
      .expect(403);
    await http
      .post('/pedidos')
      .set('Authorization', `Bearer ${tokenEmpleado}`)
      .send(datosPedido)
      .expect(403);
  });

  it('POST /pedidos rechaza un idUsuario en el body => 400', async () => {
    await http
      .post('/pedidos')
      .set('Authorization', `Bearer ${tokenClienteA}`)
      .send({ ...datosPedido, idUsuario: clienteB.id_usuario })
      .expect(400);
  });

  it('POST /pedidos con carrito vacío => 400', async () => {
    await http
      .post('/pedidos')
      .set('Authorization', `Bearer ${tokenClienteB}`)
      .send(datosPedido)
      .expect(400);
  });

  it('POST /pedidos con carrito válido => 201, total correcto y carrito vaciado', async () => {
    const idCarrito = await ponerEnCarrito(clienteA.id_usuario, [
      { idVariante: varianteId, idPresentacion: presentacionId, cantidad: 3 },
    ]);

    const res = await http
      .post('/pedidos')
      .set('Authorization', `Bearer ${tokenClienteA}`)
      .send(datosPedido)
      .expect(201);

    expect(res.body.estado).toBe('PENDIENTE');
    // 3 x 10.00 = 30.00, already a multiple of the 0.10 rounding step.
    expect(Number(res.body.total)).toBe(30);
    expect(res.body.items).toHaveLength(1);
    expect(Number(res.body.items[0].precioUnitario)).toBe(10);

    expect(await prisma.carritoDetalle.count({ where: { idCarrito } })).toBe(0);
    expect(
      await prisma.pedido.count({ where: { idPedido: res.body.idPedido, idUsuario: clienteA.id_usuario } }),
    ).toBe(1);
  });

  it('dos POST /pedidos simultáneos con el mismo carrito => un 201 y un 400, un solo pedido', async () => {
    const idCarrito = await ponerEnCarrito(clienteA.id_usuario, [
      { idVariante: varianteId, idPresentacion: presentacionId, cantidad: 1 },
    ]);
    const antes = await prisma.pedido.count({ where: { idUsuario: clienteA.id_usuario } });

    const [a, b] = await Promise.all([
      http.post('/pedidos').set('Authorization', `Bearer ${tokenClienteA}`).send(datosPedido),
      http.post('/pedidos').set('Authorization', `Bearer ${tokenClienteA}`).send(datosPedido),
    ]);

    expect([a.status, b.status].sort()).toEqual([201, 400]);
    const despues = await prisma.pedido.count({ where: { idUsuario: clienteA.id_usuario } });
    expect(despues - antes).toBe(1);
    expect(await prisma.carritoDetalle.count({ where: { idCarrito } })).toBe(0);
  });

  it('cantidad que rompe el salto => 400, no crea pedido ni vacía el carrito', async () => {
    // salto 2 / minimo 2: 3 is neither a multiple nor valid.
    const idCarrito = await ponerEnCarrito(clienteA.id_usuario, [
      { idVariante: varianteId, idPresentacion: presentacionSaltoId, cantidad: 3 },
    ]);
    const antes = await prisma.pedido.count({ where: { idUsuario: clienteA.id_usuario } });

    await http
      .post('/pedidos')
      .set('Authorization', `Bearer ${tokenClienteA}`)
      .send(datosPedido)
      .expect(400);

    expect(await prisma.pedido.count({ where: { idUsuario: clienteA.id_usuario } })).toBe(antes);
    expect(await prisma.carritoDetalle.count({ where: { idCarrito } })).toBe(1);
  });
});
