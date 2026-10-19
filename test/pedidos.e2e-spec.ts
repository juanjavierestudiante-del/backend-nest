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

  let clienteA: { id_usuario: number; email: string; rol: RolUsuario };
  let clienteB: { id_usuario: number; email: string; rol: RolUsuario };
  let admin: { id_usuario: number; email: string; rol: RolUsuario };

  const pedidosA: number[] = [];
  let pedidoB = 0;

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
});
