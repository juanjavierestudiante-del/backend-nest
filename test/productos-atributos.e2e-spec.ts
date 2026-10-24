import { type INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { EstadoGenerico, EstadoProducto, RolUsuario, TipoAtributo } from '@prisma/client';
import request from 'supertest';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

const TEST_URL = process.env.TEST_DATABASE_URL;
const describeDb = TEST_URL ? describe : describe.skip;

const noopThrottlerStorage = {
  increment: () =>
    Promise.resolve({ totalHits: 0, timeToExpire: 0, isBlocked: false, timeToBlockExpire: 0 }),
};

async function medir<T>(label: string, fn: () => Promise<T>): Promise<T> {
  const inicio = performance.now();
  const resultado = await fn();
  const duracion = (performance.now() - inicio).toFixed(1);
  console.info(`[perf] ${label}: ${duracion}ms`);
  return resultado;
}

describeDb('Productos - atributos secundarios HTTP (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let prisma: PrismaService;
  let jwt: JwtService;

  const sufijo = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const JWT_SECRET = `e2e-prod-atr-${sufijo}`;

  let tokenAdmin = '';
  let tokenEmpleado = '';
  let tokenCliente = '';

  let catPadreId = 0;
  let catHojaId = 0;

  let attrPrincipalId = 0;
  let attrTextoSecundarioId = 0;
  let attrNumeroId = 0;
  let attrBooleanoId = 0;
  let attrTextoInactivoId = 0;
  let attrCarreraId = 0;
  let attrTriggerHijoId = 0;

  let productoBaseId = 0;
  let productoConPrincipalId = 0;
  let productoInactivoId = 0;
  let productoDescontinuadoId = 0;
  let productoTriggerTipoId = 0;
  let productoTriggerHijoId = 0;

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

  function auth(token: string) {
    return { Authorization: `Bearer ${token}` };
  }

  async function crearProducto(
    nombre: string,
    idAtributoPrincipal: number | null = null,
  ): Promise<number> {
    const producto = await prisma.producto.create({
      data: {
        idCategoria: catHojaId,
        idAtributoPrincipal,
        nombre,
        slug: `${nombre.toLowerCase().replace(/\s+/g, '-')}-${sufijo}`,
        estado: EstadoProducto.Borrador,
      },
      select: { idProducto: true },
    });
    return producto.idProducto;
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

    const padre = await prisma.categoria.create({
      data: {
        nombre: `Cat Padre Atributos ${sufijo}`,
        slug: `cat-padre-atributos-${sufijo}`,
        estado: EstadoGenerico.Activo,
      },
      select: { idCategoria: true },
    });
    catPadreId = padre.idCategoria;

    const hoja = await prisma.categoria.create({
      data: {
        nombre: `Cat Hoja Atributos ${sufijo}`,
        slug: `cat-hoja-atributos-${sufijo}`,
        idCategoriaPadre: catPadreId,
        estado: EstadoGenerico.Activo,
      },
      select: { idCategoria: true },
    });
    catHojaId = hoja.idCategoria;

    const crearAtributo = (
      nombre: string,
      tipo: TipoAtributo,
      estado: EstadoGenerico = EstadoGenerico.Activo,
    ) =>
      prisma.atributo.create({
        data: {
          nombre: `${nombre} ${sufijo}`,
          tipo,
          tipoVisualizacion: 'text',
          estado,
        },
        select: { idAtributo: true },
      });

    attrPrincipalId = (await crearAtributo('Principal', TipoAtributo.TEXTO)).idAtributo;
    attrTextoSecundarioId = (await crearAtributo('Material', TipoAtributo.TEXTO)).idAtributo;
    attrNumeroId = (await crearAtributo('Tamaño', TipoAtributo.NUMERO)).idAtributo;
    attrBooleanoId = (await crearAtributo('Inflable', TipoAtributo.BOOLEANO)).idAtributo;
    attrTextoInactivoId = (
      await crearAtributo('Inactivo', TipoAtributo.TEXTO, EstadoGenerico.Inactivo)
    ).idAtributo;
    attrCarreraId = (await crearAtributo('Carrera', TipoAtributo.TEXTO)).idAtributo;
    attrTriggerHijoId = (await crearAtributo('Trigger Hijo', TipoAtributo.TEXTO)).idAtributo;

    productoBaseId = await crearProducto('Producto Base Atributos');
    productoConPrincipalId = await crearProducto('Producto Principal Atributos', attrPrincipalId);
    productoInactivoId = await crearProducto('Producto Inactivo Atributos');
    productoDescontinuadoId = await crearProducto('Producto Descontinuado Atributos');
    productoTriggerTipoId = await crearProducto('Producto Trigger Tipo');
    productoTriggerHijoId = await crearProducto('Producto Trigger Hijo');

    await prisma.producto.update({
      where: { idProducto: productoInactivoId },
      data: { estado: EstadoProducto.Inactivo },
    });
    await prisma.producto.update({
      where: { idProducto: productoDescontinuadoId },
      data: { estado: EstadoProducto.Descontinuado },
    });

    await prisma.productoAtributo.create({
      data: {
        idProducto: productoTriggerHijoId,
        idAtributo: attrTriggerHijoId,
        valorTexto: 'valor inicial',
        estado: EstadoGenerico.Activo,
      },
    });
    await prisma.producto.update({
      where: { idProducto: productoTriggerHijoId },
      data: { estado: EstadoProducto.Inactivo },
    });
  });

  afterAll(async () => {
    await app?.close();
  });

  it('requiere autenticación en todas las rutas (401)', async () => {
    await http.get(`/admin/productos/${productoBaseId}/atributos`).expect(401);
    await http
      .post(`/admin/productos/${productoBaseId}/atributos`)
      .send({ idAtributo: attrTextoSecundarioId, valorTexto: 'x' })
      .expect(401);
    await http
      .patch(`/admin/productos/${productoBaseId}/atributos/${attrTextoSecundarioId}`)
      .send({ valorTexto: 'x' })
      .expect(401);
    await http
      .patch(`/admin/productos/${productoBaseId}/atributos/${attrTextoSecundarioId}/estado`)
      .send({ estado: 'Inactivo' })
      .expect(401);
  });

  it('rechaza CLIENTE y la escritura de EMPLEADO; EMPLEADO puede leer', async () => {
    await http
      .get(`/admin/productos/${productoBaseId}/atributos`)
      .set(auth(tokenCliente))
      .expect(403);
    await http
      .post(`/admin/productos/${productoBaseId}/atributos`)
      .set(auth(tokenCliente))
      .send({ idAtributo: attrTextoSecundarioId, valorTexto: 'x' })
      .expect(403);
    await http
      .patch(`/admin/productos/${productoBaseId}/atributos/${attrTextoSecundarioId}`)
      .set(auth(tokenCliente))
      .send({ valorTexto: 'x' })
      .expect(403);
    await http
      .patch(`/admin/productos/${productoBaseId}/atributos/${attrTextoSecundarioId}/estado`)
      .set(auth(tokenCliente))
      .send({ estado: 'Inactivo' })
      .expect(403);

    await http
      .get(`/admin/productos/${productoBaseId}/atributos`)
      .set(auth(tokenEmpleado))
      .expect(200);
    await http
      .post(`/admin/productos/${productoBaseId}/atributos`)
      .set(auth(tokenEmpleado))
      .send({ idAtributo: attrTextoSecundarioId, valorTexto: 'x' })
      .expect(403);
    await http
      .patch(`/admin/productos/${productoBaseId}/atributos/${attrTextoSecundarioId}`)
      .set(auth(tokenEmpleado))
      .send({ valorTexto: 'x' })
      .expect(403);
    await http
      .patch(`/admin/productos/${productoBaseId}/atributos/${attrTextoSecundarioId}/estado`)
      .set(auth(tokenEmpleado))
      .send({ estado: 'Inactivo' })
      .expect(403);
  });

  it('devuelve 404 para producto o atributo inexistente', async () => {
    await http
      .get('/admin/productos/9999999/atributos')
      .set(auth(tokenAdmin))
      .expect(404);
    await http
      .post('/admin/productos/9999999/atributos')
      .set(auth(tokenAdmin))
      .send({ idAtributo: attrTextoSecundarioId, valorTexto: 'x' })
      .expect(404);
    await http
      .post(`/admin/productos/${productoBaseId}/atributos`)
      .set(auth(tokenAdmin))
      .send({ idAtributo: 9999999, valorTexto: 'x' })
      .expect(404);
    await http
      .patch(`/admin/productos/${productoBaseId}/atributos/9999999`)
      .set(auth(tokenAdmin))
      .send({ valorTexto: 'x' })
      .expect(404);
    await http
      .patch(`/admin/productos/${productoBaseId}/atributos/9999999/estado`)
      .set(auth(tokenAdmin))
      .send({ estado: 'Inactivo' })
      .expect(404);
  });

  it('valida payload y tipo de valor antes de llegar a la base de datos (400)', async () => {
    await http
      .post(`/admin/productos/${productoBaseId}/atributos`)
      .set(auth(tokenAdmin))
      .send({})
      .expect(400);

    await http
      .post(`/admin/productos/${productoBaseId}/atributos`)
      .set(auth(tokenAdmin))
      .send({
        idAtributo: attrTextoSecundarioId,
        valorTexto: 'x',
        valorNumero: '1.5',
      })
      .expect(400);

    await http
      .post(`/admin/productos/${productoBaseId}/atributos`)
      .set(auth(tokenAdmin))
      .send({ idAtributo: attrTextoSecundarioId, valorNumero: '1.5' })
      .expect(400);

    await http
      .post(`/admin/productos/${productoBaseId}/atributos`)
      .set(auth(tokenAdmin))
      .send({ idAtributo: attrNumeroId, valorTexto: '12' })
      .expect(400);

    await http
      .post(`/admin/productos/${productoBaseId}/atributos`)
      .set(auth(tokenAdmin))
      .send({ idAtributo: attrNumeroId, valorNumero: 'no-es-decimal' })
      .expect(400);

    await http
      .post(`/admin/productos/${productoBaseId}/atributos`)
      .set(auth(tokenAdmin))
      .send({ idAtributo: attrTextoSecundarioId, valorTexto: 'x', estado: 'Inactivo' })
      .expect(400);

    await http
      .patch(`/admin/productos/${productoBaseId}/atributos/${attrTextoSecundarioId}`)
      .set(auth(tokenAdmin))
      .send({})
      .expect(400);

    await http
      .patch(`/admin/productos/${productoBaseId}/atributos/${attrTextoSecundarioId}`)
      .set(auth(tokenAdmin))
      .send({ idAtributo: attrTextoSecundarioId })
      .expect(400);

    await http
      .patch(`/admin/productos/${productoBaseId}/atributos/${attrTextoSecundarioId}/estado`)
      .set(auth(tokenAdmin))
      .send({ estado: 'NoExiste' })
      .expect(400);
  });

  it('crea un atributo TEXTO (201)', async () => {
    const res = await http
      .post(`/admin/productos/${productoBaseId}/atributos`)
      .set(auth(tokenAdmin))
      .send({ idAtributo: attrTextoSecundarioId, valorTexto: '  Algodón  ', orden: 2 })
      .expect(201);

    expect(res.body.data).toEqual(
      expect.objectContaining({
        idProducto: productoBaseId,
        idAtributo: attrTextoSecundarioId,
        valorTexto: 'Algodón',
        valorNumero: null,
        valorBooleano: null,
        orden: 2,
        estado: EstadoGenerico.Activo,
      }),
    );
    expect(res.body.data.atributo).toEqual(
      expect.objectContaining({
        idAtributo: attrTextoSecundarioId,
        tipo: TipoAtributo.TEXTO,
      }),
    );
  });

  it('crea un atributo NUMERO con decimal string y lo devuelve como string (201)', async () => {
    const res = await http
      .post(`/admin/productos/${productoBaseId}/atributos`)
      .set(auth(tokenAdmin))
      .send({ idAtributo: attrNumeroId, valorNumero: '12.5000', orden: 1 })
      .expect(201);

    expect(res.body.data.valorTexto).toBeNull();
    expect(res.body.data.valorBooleano).toBeNull();
    expect(typeof res.body.data.valorNumero).toBe('string');
    expect(Number(res.body.data.valorNumero)).toBe(12.5);
  });

  it('crea un atributo BOOLEANO con valor false (201)', async () => {
    const res = await http
      .post(`/admin/productos/${productoBaseId}/atributos`)
      .set(auth(tokenAdmin))
      .send({ idAtributo: attrBooleanoId, valorBooleano: false, orden: 3 })
      .expect(201);

    expect(res.body.data.valorBooleano).toBe(false);
    expect(res.body.data.valorTexto).toBeNull();
    expect(res.body.data.valorNumero).toBeNull();
  });

  it('lista los atributos del producto ordenados y mide tiempos', async () => {
    const res = await medir('GET /admin/productos/:id/atributos', async () =>
      http
        .get(`/admin/productos/${productoBaseId}/atributos`)
        .set(auth(tokenEmpleado))
        .expect(200),
    );

    expect(res.body.data).toHaveLength(3);
    expect(res.body.data.map((fila: { idAtributo: number }) => fila.idAtributo)).toEqual([
      attrNumeroId,
      attrTextoSecundarioId,
      attrBooleanoId,
    ]);
    expect(res.body.data[0].valorNumero).toEqual(expect.any(String));
  });

  it('rechaza el atributo principal como secundario (409)', async () => {
    const res = await http
      .post(`/admin/productos/${productoConPrincipalId}/atributos`)
      .set(auth(tokenAdmin))
      .send({ idAtributo: attrPrincipalId, valorTexto: 'Rojo' })
      .expect(409);

    expect(res.body.message).toContain('atributo principal');
  });

  it('rechaza atributos inactivos (409)', async () => {
    const res = await http
      .post(`/admin/productos/${productoBaseId}/atributos`)
      .set(auth(tokenAdmin))
      .send({ idAtributo: attrTextoInactivoId, valorTexto: 'x' })
      .expect(409);

    expect(res.body.message).toContain('no está activo');
  });

  it('rechaza el duplicado (producto, atributo) con 409', async () => {
    const res = await http
      .post(`/admin/productos/${productoBaseId}/atributos`)
      .set(auth(tokenAdmin))
      .send({ idAtributo: attrTextoSecundarioId, valorTexto: 'Otro' })
      .expect(409);

    expect(res.body.message).toContain('ya tiene ese atributo');
  });

  it('serializa dos POST idénticos: exactamente un 201 y un 409', async () => {
    const payload = { idAtributo: attrCarreraId, valorTexto: 'Carrera' };
    const [res1, res2] = await Promise.all([
      http
        .post(`/admin/productos/${productoBaseId}/atributos`)
        .set(auth(tokenAdmin))
        .send(payload),
      http
        .post(`/admin/productos/${productoBaseId}/atributos`)
        .set(auth(tokenAdmin))
        .send(payload),
    ]);

    expect([res1.status, res2.status].sort()).toEqual([201, 409]);
  });

  it('actualiza el valor y solo el orden (PATCH 200)', async () => {
    const resValor = await http
      .patch(`/admin/productos/${productoBaseId}/atributos/${attrNumeroId}`)
      .set(auth(tokenAdmin))
      .send({ valorNumero: '20.2500' })
      .expect(200);

    expect(typeof resValor.body.data.valorNumero).toBe('string');
    expect(Number(resValor.body.data.valorNumero)).toBe(20.25);

    const resOrden = await http
      .patch(`/admin/productos/${productoBaseId}/atributos/${attrTextoSecundarioId}`)
      .set(auth(tokenAdmin))
      .send({ orden: 9 })
      .expect(200);

    expect(resOrden.body.data.orden).toBe(9);
    expect(resOrden.body.data.valorTexto).toBe('Algodón');
  });

  it('cambia el estado del atributo del producto (PATCH 200)', async () => {
    const inactivo = await http
      .patch(`/admin/productos/${productoBaseId}/atributos/${attrBooleanoId}/estado`)
      .set(auth(tokenAdmin))
      .send({ estado: 'Inactivo' })
      .expect(200);
    expect(inactivo.body.data.estado).toBe(EstadoGenerico.Inactivo);

    const activo = await http
      .patch(`/admin/productos/${productoBaseId}/atributos/${attrBooleanoId}/estado`)
      .set(auth(tokenAdmin))
      .send({ estado: 'Activo' })
      .expect(200);
    expect(activo.body.data.estado).toBe(EstadoGenerico.Activo);
  });

  it('rechaza editar atributos de un producto inactivo o descontinuado (409)', async () => {
    for (const idProducto of [productoInactivoId, productoDescontinuadoId]) {
      await http
        .post(`/admin/productos/${idProducto}/atributos`)
        .set(auth(tokenAdmin))
        .send({ idAtributo: attrTextoSecundarioId, valorTexto: 'x' })
        .expect(409);
      await http
        .patch(`/admin/productos/${idProducto}/atributos/${attrTextoSecundarioId}`)
        .set(auth(tokenAdmin))
        .send({ valorTexto: 'x' })
        .expect(409);
      await http
        .patch(`/admin/productos/${idProducto}/atributos/${attrTextoSecundarioId}/estado`)
        .set(auth(tokenAdmin))
        .send({ estado: 'Inactivo' })
        .expect(409);
    }
  });

  it('rechaza PUT y DELETE con 404', async () => {
    await http
      .put(`/admin/productos/${productoBaseId}/atributos`)
      .set(auth(tokenAdmin))
      .send({})
      .expect(404);
    await http
      .delete(`/admin/productos/${productoBaseId}/atributos`)
      .set(auth(tokenAdmin))
      .expect(404);
    await http
      .put(`/admin/productos/${productoBaseId}/atributos/${attrNumeroId}`)
      .set(auth(tokenAdmin))
      .send({})
      .expect(404);
    await http
      .delete(`/admin/productos/${productoBaseId}/atributos/${attrNumeroId}`)
      .set(auth(tokenAdmin))
      .expect(404);
  });

  it('provoca el trigger real trg_producto_atributo_tipo (SQL directo)', async () => {
    await expect(
      prisma.$executeRaw`
        INSERT INTO producto_atributo (id_producto, id_atributo, valor_texto)
        VALUES (${productoTriggerTipoId}, ${attrNumeroId}, ${'12.5'})
      `,
    ).rejects.toThrow(/atributo tipo NUMERO requiere valor_numero/);
  });

  it('provoca el trigger real trg_producto_atributo_hijo_activo (SQL directo)', async () => {
    await expect(
      prisma.$executeRaw`
        UPDATE producto_atributo
           SET estado = 'Activo'
         WHERE id_producto = ${productoTriggerHijoId}
           AND id_atributo = ${attrTriggerHijoId}
      `,
    ).rejects.toThrow(
      /No se puede activar un registro bajo un producto inactivo o descontinuado/,
    );
  });
});
