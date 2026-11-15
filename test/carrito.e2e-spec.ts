import { type INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { RolUsuario } from '@prisma/client';
import request from 'supertest';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

/**
 * HTTP e2e for the cart reads. Boots the real AppModule with configureApp so
 * the global JwtAuthGuard, RolesGuard and ValidationPipe behave as in
 * production.
 *
 *   TEST_DATABASE_URL="postgresql://…@…-pooler.…/neondb?sslmode=require" \
 *     pnpm test:e2e
 *
 * Creates its own users and catalog on a disposable Neon branch. Without
 * TEST_DATABASE_URL the suite is skipped.
 */
const TEST_URL = process.env.TEST_DATABASE_URL;
const describeDb = TEST_URL ? describe : describe.skip;

// Never blocks: this suite makes several requests and must not throttle itself.
const noopThrottlerStorage = {
  increment: () =>
    Promise.resolve({ totalHits: 0, timeToExpire: 0, isBlocked: false, timeToBlockExpire: 0 }),
};

interface LineaCreada {
  idVariante: number;
  idPresentacion: number;
}

describeDb('Carrito HTTP — lecturas (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let prisma: PrismaService;
  let jwt: JwtService;

  let tokenSinCarrito = '';
  let tokenConCarrito = '';
  let tokenAdmin = '';
  let tokenEmpleado = '';

  let idCarrito = 0;
  let idClienteSinCarrito = 0;
  let valida: LineaCreada;
  let invalida: LineaCreada;

  const sufijo = Math.floor(Math.random() * 1e8)
    .toString()
    .padStart(8, '0');

  async function crearUsuario(rol: RolUsuario, etiqueta: string): Promise<number> {
    const usuario = await prisma.usuario.create({
      data: {
        nombre: `Carrito ${etiqueta}`,
        email: `carrito-${etiqueta}-${sufijo}@example.com`,
        rol,
      },
    });
    return usuario.id_usuario;
  }

  async function crearLinea(
    etiqueta: string,
    precio: string,
    stock: number,
  ): Promise<LineaCreada> {
    const categoria = await prisma.categoria.create({
      data: { nombre: `Cat ${etiqueta} ${sufijo}`, slug: `cat-${etiqueta}-${sufijo}` },
    });
    const producto = await prisma.producto.create({
      data: {
        idCategoria: categoria.idCategoria,
        nombre: `Prod ${etiqueta} ${sufijo}`,
        slug: `prod-${etiqueta}-${sufijo}`,
      },
    });
    // id_lista_principal is assigned by an AFTER INSERT trigger.
    const productoFull = await prisma.producto.findUniqueOrThrow({
      where: { idProducto: producto.idProducto },
    });

    const presentacion = await prisma.$transaction(async (tx) => {
      const creada = await tx.presentacion.create({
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
          idPresentacion: creada.idPresentacion,
          precioUnitario: precio,
        },
      });
      return creada;
    });

    // The product trigger already created the single variant and inventory.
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
      idVariante: variante.idVariante,
      idPresentacion: presentacion.idPresentacion,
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

    idClienteSinCarrito = await crearUsuario(RolUsuario.CLIENTE, 'sin');
    const clienteConCarrito = await crearUsuario(RolUsuario.CLIENTE, 'con');
    const admin = await crearUsuario(RolUsuario.ADMIN, 'admin');
    const empleado = await crearUsuario(RolUsuario.EMPLEADO, 'empleado');

    tokenSinCarrito = jwt.sign({
      sub: idClienteSinCarrito,
      email: `carrito-sin-${sufijo}@example.com`,
      role: RolUsuario.CLIENTE,
    });
    tokenConCarrito = jwt.sign({
      sub: clienteConCarrito,
      email: `carrito-con-${sufijo}@example.com`,
      role: RolUsuario.CLIENTE,
    });
    tokenAdmin = jwt.sign({
      sub: admin,
      email: `carrito-admin-${sufijo}@example.com`,
      role: RolUsuario.ADMIN,
    });
    tokenEmpleado = jwt.sign({
      sub: empleado,
      email: `carrito-empleado-${sufijo}@example.com`,
      role: RolUsuario.EMPLEADO,
    });

    valida = await crearLinea('valida', '10.0000', 10);
    invalida = await crearLinea('invalida', '7.5000', 10);
    const varianteInvalida = await prisma.productoVariante.findUniqueOrThrow({
      where: { idVariante: invalida.idVariante },
      select: { idProducto: true },
    });
    await prisma.producto.update({
      where: { idProducto: varianteInvalida.idProducto },
      data: { estado: 'Inactivo' },
    });

    const carrito = await prisma.carrito.create({ data: { idUsuario: clienteConCarrito } });
    idCarrito = carrito.idCarrito;
    await prisma.carritoDetalle.createMany({
      data: [
        {
          idCarrito,
          idVariante: valida.idVariante,
          idPresentacion: valida.idPresentacion,
          cantidad: 3,
        },
        {
          idCarrito,
          idVariante: invalida.idVariante,
          idPresentacion: invalida.idPresentacion,
          cantidad: 1,
        },
      ],
    });
  });

  afterAll(async () => {
    await app?.close();
  });

  it('GET /carrito y /carrito/count sin token => 401', async () => {
    await http.get('/carrito').expect(401);
    await http.get('/carrito/count').expect(401);
  });

  it('ADMIN y EMPLEADO => 403 en ambos endpoints', async () => {
    await http.get('/carrito').set('Authorization', `Bearer ${tokenAdmin}`).expect(403);
    await http
      .get('/carrito/count')
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .expect(403);
    await http.get('/carrito').set('Authorization', `Bearer ${tokenEmpleado}`).expect(403);
    await http
      .get('/carrito/count')
      .set('Authorization', `Bearer ${tokenEmpleado}`)
      .expect(403);
  });

  it('carrito inexistente => vacío con idCarrito null', async () => {
    const res = await http
      .get('/carrito')
      .set('Authorization', `Bearer ${tokenSinCarrito}`)
      .expect(200);

    expect(res.headers['x-ratelimit-limit']).toBe('60');
    expect(res.body).toEqual({
      idCarrito: null,
      fechaCreacion: null,
      items: [],
      total: '0.00',
      lineas: 0,
      unidades: 0,
    });

    const count = await http
      .get('/carrito/count')
      .set('Authorization', `Bearer ${tokenSinCarrito}`)
      .expect(200);
    expect(count.headers['x-ratelimit-limit']).toBe('120');
    expect(count.body).toEqual({ count: 0, unidades: 0 });
  });

  it('devuelve líneas válidas e inválidas marcadas, sin borrarlas', async () => {
    const res = await http
      .get('/carrito')
      .set('Authorization', `Bearer ${tokenConCarrito}`)
      .expect(200);

    expect(res.body.idCarrito).toBe(idCarrito);
    expect(res.body.lineas).toBe(2);
    expect(res.body.unidades).toBe(4);
    // Only the catalog-valid line is added to the total.
    expect(res.body.total).toBe('30.00');

    const [lineaValida, lineaInvalida] = res.body.items;
    expect(lineaValida).toMatchObject({
      idDetalle: expect.any(Number),
      cantidad: 3,
      precioUnitario: '10',
      totalLinea: '30.00',
      stockActual: 10,
      disponible: true,
      stockSuficiente: true,
      motivo: null,
      producto: { slug: `prod-valida-${sufijo}` },
      variante: { sku: expect.any(String) },
      presentacion: { nombre: 'Unidad', salto: 1, minimo: 1 },
    });
    expect(lineaInvalida).toMatchObject({
      cantidad: 1,
      disponible: false,
      stockSuficiente: true,
      motivo: expect.any(String),
    });
    expect(lineaInvalida.motivo.length).toBeGreaterThan(0);
    expect(lineaInvalida.totalLinea).toBeNull();

    // GET must not delete or mutate the invalid line.
    expect(
      await prisma.carritoDetalle.count({ where: { idCarrito } }),
    ).toBe(2);
  });

  it('GET /carrito/count cuenta líneas inválidas y suma unidades', async () => {
    const res = await http
      .get('/carrito/count')
      .set('Authorization', `Bearer ${tokenConCarrito}`)
      .expect(200);

    expect(res.body).toEqual({ count: 2, unidades: 4 });
  });

  it('PUT /carrito y PUT /carrito/count => 404', async () => {
    await http
      .put('/carrito')
      .set('Authorization', `Bearer ${tokenConCarrito}`)
      .send({})
      .expect(404);
    await http
      .put('/carrito/count')
      .set('Authorization', `Bearer ${tokenConCarrito}`)
      .send({})
      .expect(404);
  });

  it('la respuesta no expone datos internos de otros usuarios', async () => {
    const res = await http
      .get('/carrito')
      .set('Authorization', `Bearer ${tokenConCarrito}`)
      .expect(200);

    expect(JSON.stringify(res.body)).not.toContain('password');
    expect(JSON.stringify(res.body)).not.toContain('@example.com');
  });
});
