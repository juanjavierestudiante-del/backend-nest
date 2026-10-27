import { type INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { EstadoGenerico, EstadoProducto, Prisma, RolUsuario } from '@prisma/client';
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

type ProductoFixture = { idProducto: number; idListaPrincipal: number };
type PresentacionFixture = { idPresentacion: number; idPrecioPrincipal: number | null };

describeDb('Productos - listas de precio HTTP (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let prisma: PrismaService;
  let jwt: JwtService;

  const sufijo = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const JWT_SECRET = `e2e-prod-listas-${sufijo}`;

  let tokenAdmin = '';
  let tokenEmpleado = '';
  let tokenCliente = '';

  let catPadreId = 0;
  let catHojaId = 0;

  let productoListas: ProductoFixture;
  let productoRenombrar: ProductoFixture;
  let productoPrecios: ProductoFixture;
  let productoPrecioListaInactiva: ProductoFixture;
  let productoPrecioPresInactiva: ProductoFixture;
  let productoCoverage: ProductoFixture;
  let productoTriggerLista: ProductoFixture;
  let productoTriggerCobertura: ProductoFixture;
  let productoTriggerCoherencia: ProductoFixture;
  let productoOtro: ProductoFixture;
  let productoInactivo: ProductoFixture;
  let productoDescontinuado: ProductoFixture;
  let productoRaceLista: ProductoFixture;
  let productoRacePrecio: ProductoFixture;
  let productoRaceCobertura: ProductoFixture;

  let presListas1Id = 0;
  let presPreciosId = 0;
  let presPrecios2Id = 0;
  let presListaInactivaId = 0;
  let presInactivaId = 0;
  let presCoverageId = 0;
  let presOtroId = 0;
  let presInactivoId = 0;
  let presDescontinuadoId = 0;
  let presRacePrecioId = 0;
  let presRaceActivaId = 0;
  let precioRaceActivaId = 0;

  let precioCoverageId = 0;
  let precioTriggerCoberturaId = 0;
  let precioInactivoId = 0;
  let precioDescontinuadoId = 0;

  let listaMayoristaId = 0;
  let listaInactivaId = 0;
  let listaPresInactivaId = 0;
  let listaInactivoId = 0;
  let listaDescontinuadoId = 0;
  let listaRacePrecioId = 0;

  let listaColoresId = 0;
  let listaSeccion2Id = 0;
  let precioColoresId = 0;
  let precioPrecios2Id = 0;
  let precioListaInactivaId = 0;
  let precioPresInactivaId = 0;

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
    estado: EstadoProducto = EstadoProducto.Borrador,
  ): Promise<ProductoFixture> {
    const creado = await prisma.producto.create({
      data: {
        idCategoria: catHojaId,
        nombre,
        slug: `${nombre.toLowerCase().replace(/\s+/g, '-')}-${sufijo}`,
        estado: EstadoProducto.Borrador,
      },
      select: { idProducto: true },
    });
    const fila = await prisma.producto.findUniqueOrThrow({
      where: { idProducto: creado.idProducto },
      select: { idListaPrincipal: true },
    });
    if (fila.idListaPrincipal === null) {
      throw new Error('El producto de prueba no tiene lista principal.');
    }
    if (estado !== EstadoProducto.Borrador) {
      await prisma.producto.update({
        where: { idProducto: creado.idProducto },
        data: { estado },
      });
    }
    return { idProducto: creado.idProducto, idListaPrincipal: fila.idListaPrincipal };
  }

  async function crearPresentacionDirecta(
    producto: ProductoFixture,
    nombre: string,
    opciones: {
      estado?: EstadoGenerico;
      principal?: boolean;
      precio?: string | null;
    } = {},
  ): Promise<PresentacionFixture> {
    const estado = opciones.estado ?? EstadoGenerico.Activo;
    return prisma.$transaction(async (tx) => {
      const pres = await tx.presentacion.create({
        data: {
          idProducto: producto.idProducto,
          nombre,
          unidadesReferencia: 100,
          salto: 10,
          minimo: 20,
          principal: opciones.principal ?? false,
          orden: 0,
          estado,
        },
        select: { idPresentacion: true },
      });
      let idPrecioPrincipal: number | null = null;
      if (opciones.precio !== null) {
        const precio = await tx.precioPresentacion.create({
          data: {
            idListaPrecio: producto.idListaPrincipal,
            idPresentacion: pres.idPresentacion,
            precioUnitario: new Prisma.Decimal(opciones.precio ?? '10.0000'),
            estado,
          },
          select: { idPrecio: true },
        });
        idPrecioPrincipal = precio.idPrecio;
      }
      return { idPresentacion: pres.idPresentacion, idPrecioPrincipal };
    });
  }

  async function crearListaDirecta(
    producto: ProductoFixture,
    nombre: string,
    estado: EstadoGenerico = EstadoGenerico.Activo,
  ): Promise<number> {
    const lista = await prisma.listaPrecio.create({
      data: { idProducto: producto.idProducto, nombre, orden: 0, estado },
      select: { idListaPrecio: true },
    });
    return lista.idListaPrecio;
  }

  async function crearPrecioDirecto(
    idListaPrecio: number,
    idPresentacion: number,
    precioUnitario: string,
    estado: EstadoGenerico = EstadoGenerico.Activo,
  ): Promise<number> {
    const precio = await prisma.precioPresentacion.create({
      data: {
        idListaPrecio,
        idPresentacion,
        precioUnitario: new Prisma.Decimal(precioUnitario),
        estado,
      },
      select: { idPrecio: true },
    });
    return precio.idPrecio;
  }

  function payloadLista(nombre: string, extra: Record<string, unknown> = {}) {
    return { nombre, ...extra };
  }

  function payloadPrecio(idPresentacion: number, precioUnitario: string) {
    return { idPresentacion, precioUnitario };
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
        nombre: `Cat Padre Listas ${sufijo}`,
        slug: `cat-padre-listas-${sufijo}`,
        estado: EstadoGenerico.Activo,
      },
      select: { idCategoria: true },
    });
    catPadreId = padre.idCategoria;

    const hoja = await prisma.categoria.create({
      data: {
        nombre: `Cat Hoja Listas ${sufijo}`,
        slug: `cat-hoja-listas-${sufijo}`,
        idCategoriaPadre: catPadreId,
        estado: EstadoGenerico.Activo,
      },
      select: { idCategoria: true },
    });
    catHojaId = hoja.idCategoria;

    productoListas = await crearProducto('Producto Listas Precio');
    const pl1 = await crearPresentacionDirecta(productoListas, 'Bolsa x 100');
    await crearPresentacionDirecta(productoListas, 'Caja x 200');
    presListas1Id = pl1.idPresentacion;

    productoRenombrar = await crearProducto('Producto Renombrar Lista');
    await crearPresentacionDirecta(productoRenombrar, 'Unica');

    productoPrecios = await crearProducto('Producto Precios Lista');
    const pp1 = await crearPresentacionDirecta(productoPrecios, 'Bolsa x 100');
    const pp2 = await crearPresentacionDirecta(productoPrecios, 'Caja x 200');
    presPreciosId = pp1.idPresentacion;
    presPrecios2Id = pp2.idPresentacion;
    listaMayoristaId = await crearListaDirecta(productoPrecios, 'Mayorista');
    await crearPrecioDirecto(listaMayoristaId, presPreciosId, '0.1500');

    productoPrecioListaInactiva = await crearProducto('Producto Lista Inactiva');
    const pli = await crearPresentacionDirecta(productoPrecioListaInactiva, 'Bolsa x 100');
    presListaInactivaId = pli.idPresentacion;
    listaInactivaId = await crearListaDirecta(
      productoPrecioListaInactiva,
      'Lista inactiva',
      EstadoGenerico.Inactivo,
    );
    precioListaInactivaId = await crearPrecioDirecto(
      listaInactivaId,
      presListaInactivaId,
      '0.1000',
      EstadoGenerico.Inactivo,
    );

    productoPrecioPresInactiva = await crearProducto('Producto Presentacion Inactiva');
    const ppi = await crearPresentacionDirecta(productoPrecioPresInactiva, 'Inactiva', {
      estado: EstadoGenerico.Inactivo,
      precio: null,
    });
    presInactivaId = ppi.idPresentacion;
    listaPresInactivaId = await crearListaDirecta(productoPrecioPresInactiva, 'Mayorista');
    precioPresInactivaId = await crearPrecioDirecto(
      listaPresInactivaId,
      presInactivaId,
      '0.1000',
      EstadoGenerico.Inactivo,
    );

    productoCoverage = await crearProducto('Producto Cobertura Principal');
    const pc = await crearPresentacionDirecta(productoCoverage, 'Unica');
    presCoverageId = pc.idPresentacion;
    precioCoverageId = pc.idPrecioPrincipal as number;

    productoTriggerLista = await crearProducto('Producto Trigger Lista');
    await crearPresentacionDirecta(productoTriggerLista, 'Unica');

    productoTriggerCobertura = await crearProducto('Producto Trigger Cobertura');
    const ptc = await crearPresentacionDirecta(productoTriggerCobertura, 'Unica');
    precioTriggerCoberturaId = ptc.idPrecioPrincipal as number;

    productoTriggerCoherencia = await crearProducto('Producto Trigger Coherencia');
    await crearPresentacionDirecta(productoTriggerCoherencia, 'Unica');

    productoOtro = await crearProducto('Producto Otro Coherencia');
    const po = await crearPresentacionDirecta(productoOtro, 'Unica');
    presOtroId = po.idPresentacion;

    productoInactivo = await crearProducto('Producto Inactivo Listas');
    const pi = await crearPresentacionDirecta(productoInactivo, 'Unica');
    presInactivoId = pi.idPresentacion;
    precioInactivoId = pi.idPrecioPrincipal as number;
    listaInactivoId = await crearListaDirecta(productoInactivo, 'Mayorista');
    await crearPrecioDirecto(listaInactivoId, presInactivoId, '0.1000');
    await prisma.producto.update({
      where: { idProducto: productoInactivo.idProducto },
      data: { estado: EstadoProducto.Inactivo },
    });

    productoDescontinuado = await crearProducto('Producto Descontinuado Listas');
    const pd = await crearPresentacionDirecta(productoDescontinuado, 'Unica');
    presDescontinuadoId = pd.idPresentacion;
    precioDescontinuadoId = pd.idPrecioPrincipal as number;
    listaDescontinuadoId = await crearListaDirecta(productoDescontinuado, 'Mayorista');
    await crearPrecioDirecto(listaDescontinuadoId, presDescontinuadoId, '0.1000');
    await prisma.producto.update({
      where: { idProducto: productoDescontinuado.idProducto },
      data: { estado: EstadoProducto.Descontinuado },
    });

    productoRaceLista = await crearProducto('Producto Carrera Lista');

    productoRacePrecio = await crearProducto('Producto Carrera Precio');
    const prp = await crearPresentacionDirecta(productoRacePrecio, 'Unica');
    presRacePrecioId = prp.idPresentacion;
    listaRacePrecioId = await crearListaDirecta(productoRacePrecio, 'Mayorista');

    productoRaceCobertura = await crearProducto('Producto Carrera Cobertura');
    const prc = await crearPresentacionDirecta(productoRaceCobertura, 'Activa Carrera');
    presRaceActivaId = prc.idPresentacion;
    precioRaceActivaId = prc.idPrecioPrincipal as number;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('requiere autenticación en todas las rutas (401)', async () => {
    const base = `/admin/productos/${productoListas.idProducto}/listas-precio`;
    await http.get(base).expect(401);
    await http.post(base).send(payloadLista('Sin token')).expect(401);
    await http.patch(`${base}/1`).send({ orden: 1 }).expect(401);
    await http.patch(`${base}/1/estado`).send({ estado: 'Inactivo' }).expect(401);
    await http.get(`${base}/1/precios`).expect(401);
    await http.post(`${base}/1/precios`).send(payloadPrecio(1, '1.0000')).expect(401);
    await http.patch(`${base}/1/precios/1`).send({ precioUnitario: '1.0000' }).expect(401);
    await http
      .patch(`${base}/1/precios/1/estado`)
      .send({ estado: 'Inactivo' })
      .expect(401);
  });

  it('rechaza CLIENTE y la escritura de EMPLEADO; EMPLEADO puede leer', async () => {
    const base = `/admin/productos/${productoListas.idProducto}/listas-precio`;
    const principal = productoListas.idListaPrincipal;

    await http.get(base).set(auth(tokenCliente)).expect(403);
    await http.post(base).set(auth(tokenCliente)).send(payloadLista('Cliente')).expect(403);
    await http.patch(`${base}/${principal}`).set(auth(tokenCliente)).send({ orden: 1 }).expect(403);
    await http
      .patch(`${base}/${principal}/estado`)
      .set(auth(tokenCliente))
      .send({ estado: 'Inactivo' })
      .expect(403);
    await http.get(`${base}/${principal}/precios`).set(auth(tokenCliente)).expect(403);
    await http
      .post(`${base}/${principal}/precios`)
      .set(auth(tokenCliente))
      .send(payloadPrecio(presListas1Id, '1.0000'))
      .expect(403);
    await http
      .patch(`${base}/${principal}/precios/1`)
      .set(auth(tokenCliente))
      .send({ precioUnitario: '1.0000' })
      .expect(403);
    await http
      .patch(`${base}/${principal}/precios/1/estado`)
      .set(auth(tokenCliente))
      .send({ estado: 'Inactivo' })
      .expect(403);

    await http.get(base).set(auth(tokenEmpleado)).expect(200);
    await http.get(`${base}/${principal}/precios`).set(auth(tokenEmpleado)).expect(200);
    await http.post(base).set(auth(tokenEmpleado)).send(payloadLista('Empleado')).expect(403);
    await http
      .patch(`${base}/${principal}`)
      .set(auth(tokenEmpleado))
      .send({ orden: 1 })
      .expect(403);
    await http
      .patch(`${base}/${principal}/estado`)
      .set(auth(tokenEmpleado))
      .send({ estado: 'Inactivo' })
      .expect(403);
    await http
      .post(`${base}/${principal}/precios`)
      .set(auth(tokenEmpleado))
      .send(payloadPrecio(presListas1Id, '1.0000'))
      .expect(403);
    await http
      .patch(`${base}/${principal}/precios/1`)
      .set(auth(tokenEmpleado))
      .send({ precioUnitario: '1.0000' })
      .expect(403);
    await http
      .patch(`${base}/${principal}/precios/1/estado`)
      .set(auth(tokenEmpleado))
      .send({ estado: 'Inactivo' })
      .expect(403);
  });

  it('devuelve 404 para producto, lista o precio inexistente', async () => {
    const base = `/admin/productos/${productoListas.idProducto}/listas-precio`;

    await http.get('/admin/productos/9999999/listas-precio').set(auth(tokenAdmin)).expect(404);
    await http
      .post('/admin/productos/9999999/listas-precio')
      .set(auth(tokenAdmin))
      .send(payloadLista('Inexistente'))
      .expect(404);
    await http
      .patch('/admin/productos/9999999/listas-precio/1')
      .set(auth(tokenAdmin))
      .send({ orden: 1 })
      .expect(404);
    await http
      .patch('/admin/productos/9999999/listas-precio/1/estado')
      .set(auth(tokenAdmin))
      .send({ estado: 'Inactivo' })
      .expect(404);

    await http.patch(`${base}/9999999`).set(auth(tokenAdmin)).send({ orden: 1 }).expect(404);
    await http
      .patch(`${base}/9999999/estado`)
      .set(auth(tokenAdmin))
      .send({ estado: 'Inactivo' })
      .expect(404);

    await http
      .get(`/admin/productos/${productoListas.idProducto}/listas-precio/9999999/precios`)
      .set(auth(tokenAdmin))
      .expect(404);
    await http
      .post(`${base}/9999999/precios`)
      .set(auth(tokenAdmin))
      .send(payloadPrecio(presListas1Id, '1.0000'))
      .expect(404);
    await http
      .post(`${base}/${productoListas.idListaPrincipal}/precios`)
      .set(auth(tokenAdmin))
      .send(payloadPrecio(9999999, '1.0000'))
      .expect(404);
    await http
      .post(`${base}/${productoListas.idListaPrincipal}/precios`)
      .set(auth(tokenAdmin))
      .send(payloadPrecio(presOtroId, '1.0000'))
      .expect(404);

    await http
      .patch(`${base}/${productoListas.idListaPrincipal}/precios/9999999`)
      .set(auth(tokenAdmin))
      .send({ precioUnitario: '1.0000' })
      .expect(404);
    await http
      .patch(`${base}/${productoListas.idListaPrincipal}/precios/9999999/estado`)
      .set(auth(tokenAdmin))
      .send({ estado: 'Inactivo' })
      .expect(404);
  });

  it('valida payloads y reglas de precio antes de la base de datos (400)', async () => {
    const base = `/admin/productos/${productoListas.idProducto}/listas-precio`;
    const principal = productoListas.idListaPrincipal;

    await http.post(base).set(auth(tokenAdmin)).send({}).expect(400);
    await http.post(base).set(auth(tokenAdmin)).send(payloadLista('')).expect(400);
    await http.post(base).set(auth(tokenAdmin)).send(payloadLista('   ')).expect(400);
    await http
      .post(base)
      .set(auth(tokenAdmin))
      .send(payloadLista('x'.repeat(101)))
      .expect(400);
    await http
      .post(base)
      .set(auth(tokenAdmin))
      .send(payloadLista('Color', { orden: -1 }))
      .expect(400);
    await http
      .post(base)
      .set(auth(tokenAdmin))
      .send(payloadLista('Color', { estado: 'Activo' }))
      .expect(400);

    await http.patch(`${base}/${principal}`).set(auth(tokenAdmin)).send({}).expect(400);
    await http
      .patch(`${base}/${principal}`)
      .set(auth(tokenAdmin))
      .send({ estado: 'Inactivo' })
      .expect(400);
    await http
      .patch(`${base}/${principal}/estado`)
      .set(auth(tokenAdmin))
      .send({ estado: 'NoExiste' })
      .expect(400);

    await http
      .post(`${base}/${principal}/precios`)
      .set(auth(tokenAdmin))
      .send({})
      .expect(400);
    await http
      .post(`${base}/${principal}/precios`)
      .set(auth(tokenAdmin))
      .send({ idPresentacion: presListas1Id })
      .expect(400);
    await http
      .post(`${base}/${principal}/precios`)
      .set(auth(tokenAdmin))
      .send(payloadPrecio(0, '1.0000'))
      .expect(400);
    await http
      .post(`${base}/${principal}/precios`)
      .set(auth(tokenAdmin))
      .send(payloadPrecio(presListas1Id, '0.0000'))
      .expect(400);
    await http
      .post(`${base}/${principal}/precios`)
      .set(auth(tokenAdmin))
      .send(payloadPrecio(presListas1Id, '-1.0000'))
      .expect(400);
    await http
      .post(`${base}/${principal}/precios`)
      .set(auth(tokenAdmin))
      .send(payloadPrecio(presListas1Id, '12.12345'))
      .expect(400);
    await http
      .post(`${base}/${principal}/precios`)
      .set(auth(tokenAdmin))
      .send({ ...payloadPrecio(presListas1Id, '1.0000'), estado: 'Activo' })
      .expect(400);

    await http
      .patch(`${base}/${principal}/precios/1`)
      .set(auth(tokenAdmin))
      .send({})
      .expect(400);
    await http
      .patch(`${base}/${principal}/precios/1`)
      .set(auth(tokenAdmin))
      .send({ precioUnitario: '0' })
      .expect(400);
    await http
      .patch(`${base}/${principal}/precios/1/estado`)
      .set(auth(tokenAdmin))
      .send({ estado: 'NoExiste' })
      .expect(400);
  });

  it('crea listas secundarias y las lista ordenadas con esPrincipal (201/200)', async () => {
    const base = `/admin/productos/${productoListas.idProducto}/listas-precio`;

    const colores = await http
      .post(base)
      .set(auth(tokenAdmin))
      .send(payloadLista('  Colores  ', { orden: 2 }))
      .expect(201);
    listaColoresId = colores.body.data.idListaPrecio;

    expect(colores.body.data).toEqual(
      expect.objectContaining({
        idProducto: productoListas.idProducto,
        nombre: 'Colores',
        orden: 2,
        estado: EstadoGenerico.Activo,
        esPrincipal: false,
      }),
    );

    const seccion = await http
      .post(base)
      .set(auth(tokenAdmin))
      .send(payloadLista('Seccion 2', { orden: 3 }))
      .expect(201);
    listaSeccion2Id = seccion.body.data.idListaPrecio;

    const listado = await medir('GET /admin/productos/:id/listas-precio', async () =>
      http.get(base).set(auth(tokenEmpleado)).expect(200),
    );

    expect(listado.body.data).toHaveLength(3);
    expect(listado.body.data.map((fila: { nombre: string }) => fila.nombre)).toEqual([
      'Principal',
      'Colores',
      'Seccion 2',
    ]);
    expect(listado.body.data[0].esPrincipal).toBe(true);
    expect(listado.body.data[1].esPrincipal).toBe(false);
    expect(listado.body.data[2].esPrincipal).toBe(false);

    const precios = await medir('GET /admin/productos/:id/listas-precio/:id/precios', async () =>
      http.get(`${base}/${productoListas.idListaPrincipal}/precios`).set(auth(tokenEmpleado)).expect(200),
    );
    expect(precios.body.data).toHaveLength(2);
    expect(precios.body.data.every((fila: { precioUnitario: string }) => typeof fila.precioUnitario === 'string')).toBe(true);
  });

  it('impone nombre único por producto sin distinguir mayúsculas (409)', async () => {
    const base = `/admin/productos/${productoListas.idProducto}/listas-precio`;

    const duplicada = await http
      .post(base)
      .set(auth(tokenAdmin))
      .send(payloadLista('colores'))
      .expect(409);
    expect(duplicada.body.message).toContain('lista de precio');

    await http
      .post(base)
      .set(auth(tokenAdmin))
      .send(payloadLista('Principal'))
      .expect(409);

    await http
      .patch(`${base}/${listaSeccion2Id}`)
      .set(auth(tokenAdmin))
      .send({ nombre: 'COLORES' })
      .expect(409);

    const renombrada = await http
      .patch(`${base}/${listaColoresId}`)
      .set(auth(tokenAdmin))
      .send({ nombre: 'Colores destacados' })
      .expect(200);
    expect(renombrada.body.data.nombre).toBe('Colores destacados');

    // A secondary list cannot take the principal name, and that intent must
    // not modify the principal row.
    const choquePrincipal = await http
      .patch(`${base}/${listaSeccion2Id}`)
      .set(auth(tokenAdmin))
      .send({ nombre: 'Principal' })
      .expect(409);
    expect(choquePrincipal.body.message).toContain('lista de precio');

    // Renaming the principal list is forbidden even when the name is free.
    const renombrarPrincipal = await http
      .patch(`${base}/${productoListas.idListaPrincipal}`)
      .set(auth(tokenAdmin))
      .send({ nombre: 'Precios base' })
      .expect(409);
    expect(renombrarPrincipal.body.message).toBe(
      'La lista principal no se puede renombrar; solo se puede cambiar su orden.',
    );

    const principalFila = await prisma.listaPrecio.findUniqueOrThrow({
      where: { idListaPrecio: productoListas.idListaPrincipal },
      select: { nombre: true },
    });
    expect(principalFila.nombre).toBe('Principal');

    // Only the order of the principal list may change.
    const reordenada = await http
      .patch(`${base}/${productoListas.idListaPrincipal}`)
      .set(auth(tokenAdmin))
      .send({ orden: 9 })
      .expect(200);
    expect(reordenada.body.data).toEqual(
      expect.objectContaining({
        nombre: 'Principal',
        orden: 9,
        esPrincipal: true,
      }),
    );

    const seccion = await http
      .patch(`${base}/${listaSeccion2Id}`)
      .set(auth(tokenAdmin))
      .send({ nombre: 'Mayorista' })
      .expect(200);
    expect(seccion.body.data.esPrincipal).toBe(false);

    const principalFinal = await prisma.listaPrecio.findUniqueOrThrow({
      where: { idListaPrecio: productoListas.idListaPrincipal },
      select: { nombre: true, orden: true },
    });
    expect(principalFinal).toEqual({ nombre: 'Principal', orden: 9 });
  });

  it('desactiva una lista secundaria y cascada sus precios por trigger (200)', async () => {
    const base = `/admin/productos/${productoListas.idProducto}/listas-precio`;

    const creado = await http
      .post(`${base}/${listaColoresId}/precios`)
      .set(auth(tokenAdmin))
      .send(payloadPrecio(presListas1Id, '0.5000'))
      .expect(201);
    precioColoresId = creado.body.data.idPrecio;
    expect(creado.body.data.precioUnitario).toBe('0.5');

    const inactiva = await http
      .patch(`${base}/${listaColoresId}/estado`)
      .set(auth(tokenAdmin))
      .send({ estado: 'Inactivo' })
      .expect(200);
    expect(inactiva.body.data.estado).toBe(EstadoGenerico.Inactivo);

    const preciosInactivos = await http
      .get(`${base}/${listaColoresId}/precios`)
      .set(auth(tokenEmpleado))
      .expect(200);
    expect(preciosInactivos.body.data[0].estado).toBe(EstadoGenerico.Inactivo);

    await http
      .patch(`${base}/${listaColoresId}/estado`)
      .set(auth(tokenAdmin))
      .send({ estado: 'Activo' })
      .expect(200);

    const preciosTrasReactivar = await http
      .get(`${base}/${listaColoresId}/precios`)
      .set(auth(tokenEmpleado))
      .expect(200);
    expect(preciosTrasReactivar.body.data[0].estado).toBe(EstadoGenerico.Inactivo);

    const precioActivo = await http
      .patch(`${base}/${listaColoresId}/precios/${precioColoresId}/estado`)
      .set(auth(tokenAdmin))
      .send({ estado: 'Activo' })
      .expect(200);
    expect(precioActivo.body.data.estado).toBe(EstadoGenerico.Activo);
  });

  it('no permite desactivar la lista principal (409)', async () => {
    const base = `/admin/productos/${productoRenombrar.idProducto}/listas-precio`;

    const res = await http
      .patch(`${base}/${productoRenombrar.idListaPrincipal}/estado`)
      .set(auth(tokenAdmin))
      .send({ estado: 'Inactivo' })
      .expect(409);
    expect(res.body.message).toContain('lista principal');

    const listado = await http.get(base).set(auth(tokenAdmin)).expect(200);
    expect(listado.body.data[0].estado).toBe(EstadoGenerico.Activo);
    expect(listado.body.data[0].esPrincipal).toBe(true);
  });

  it('crea un precio por lista x presentación y rechaza el duplicado (201/409)', async () => {
    const base = `/admin/productos/${productoPrecios.idProducto}/listas-precio`;

    const creado = await http
      .post(`${base}/${listaMayoristaId}/precios`)
      .set(auth(tokenAdmin))
      .send(payloadPrecio(presPrecios2Id, '0.1800'))
      .expect(201);
    precioPrecios2Id = creado.body.data.idPrecio;

    expect(creado.body.data).toEqual(
      expect.objectContaining({
        idListaPrecio: listaMayoristaId,
        idPresentacion: presPrecios2Id,
        presentacionNombre: 'Caja x 200',
        estado: EstadoGenerico.Activo,
      }),
    );
    expect(creado.body.data.precioUnitario).toBe('0.18');

    const duplicado = await http
      .post(`${base}/${listaMayoristaId}/precios`)
      .set(auth(tokenAdmin))
      .send(payloadPrecio(presPrecios2Id, '0.1900'))
      .expect(409);
    expect(duplicado.body.message).toContain('ya tiene un precio');

    const filas = await prisma.precioPresentacion.findMany({
      where: { idListaPrecio: listaMayoristaId, idPresentacion: presPrecios2Id },
      select: { idPrecio: true },
    });
    expect(filas).toHaveLength(1);
  });

  it('actualiza el precio unitario de una lista secundaria (200)', async () => {
    const base = `/admin/productos/${productoPrecios.idProducto}/listas-precio`;

    const res = await http
      .patch(`${base}/${listaMayoristaId}/precios/${precioPrecios2Id}`)
      .set(auth(tokenAdmin))
      .send({ precioUnitario: '0.2300' })
      .expect(200);

    expect(res.body.data.precioUnitario).toBe('0.23');

    const fila = await prisma.precioPresentacion.findUniqueOrThrow({
      where: { idPrecio: precioPrecios2Id },
      select: { precioUnitario: true },
    });
    expect(fila.precioUnitario.toString()).toBe('0.23');
  });

  it('activa y desactiva precios solo con lista y presentación activas (200/409)', async () => {
    const basePrecios = `/admin/productos/${productoPrecios.idProducto}/listas-precio`;

    const inactivo = await http
      .patch(`${basePrecios}/${listaMayoristaId}/precios/${precioPrecios2Id}/estado`)
      .set(auth(tokenAdmin))
      .send({ estado: 'Inactivo' })
      .expect(200);
    expect(inactivo.body.data.estado).toBe(EstadoGenerico.Inactivo);

    const activo = await http
      .patch(`${basePrecios}/${listaMayoristaId}/precios/${precioPrecios2Id}/estado`)
      .set(auth(tokenAdmin))
      .send({ estado: 'Activo' })
      .expect(200);
    expect(activo.body.data.estado).toBe(EstadoGenerico.Activo);

    const baseListaInactiva = `/admin/productos/${productoPrecioListaInactiva.idProducto}/listas-precio`;
    await http
      .patch(`${baseListaInactiva}/${listaInactivaId}/precios/${precioListaInactivaId}/estado`)
      .set(auth(tokenAdmin))
      .send({ estado: 'Activo' })
      .expect(409);
    await http
      .post(`${baseListaInactiva}/${listaInactivaId}/precios`)
      .set(auth(tokenAdmin))
      .send(payloadPrecio(presListaInactivaId, '1.0000'))
      .expect(409);

    const basePresInactiva = `/admin/productos/${productoPrecioPresInactiva.idProducto}/listas-precio`;
    await http
      .patch(`${basePresInactiva}/${listaPresInactivaId}/precios/${precioPresInactivaId}/estado`)
      .set(auth(tokenAdmin))
      .send({ estado: 'Activo' })
      .expect(409);
    await http
      .post(`${basePresInactiva}/${listaPresInactivaId}/precios`)
      .set(auth(tokenAdmin))
      .send(payloadPrecio(presInactivaId, '1.0000'))
      .expect(409);
  });

  it('no quita el precio de la principal si deja una presentación activa sin cobertura (409)', async () => {
    const base = `/admin/productos/${productoCoverage.idProducto}/listas-precio`;

    const res = await http
      .patch(
        `${base}/${productoCoverage.idListaPrincipal}/precios/${precioCoverageId}/estado`,
      )
      .set(auth(tokenAdmin))
      .send({ estado: 'Inactivo' })
      .expect(409);

    // The 409 must come from the service pre-validation, not from the deferred
    // trigger at COMMIT (whose message is different and would surface as a 500).
    expect(res.body.message).toBe(
      'No se puede quitar el precio de la lista principal de una presentación activa.',
    );
    expect(res.body.message).not.toContain(
      'La lista principal debe tener precio para toda presentación activa',
    );

    const fila = await prisma.precioPresentacion.findUniqueOrThrow({
      where: { idPrecio: precioCoverageId },
      select: { estado: true },
    });
    expect(fila.estado).toBe(EstadoGenerico.Activo);

    const presentaciones = await http
      .get(`/admin/productos/${productoCoverage.idProducto}/presentaciones`)
      .set(auth(tokenAdmin))
      .expect(200);
    expect(presentaciones.body.data[0].estadoPrecioPrincipal).toBe(EstadoGenerico.Activo);
    expect(presentaciones.body.data[0].idPresentacion).toBe(presCoverageId);
  });

  it('rechaza mutaciones de listas y precios en productos inactivo o descontinuado (409)', async () => {
    const casos = [
      {
        producto: productoInactivo,
        lista: listaInactivoId,
        precio: precioInactivoId,
      },
      {
        producto: productoDescontinuado,
        lista: listaDescontinuadoId,
        precio: precioDescontinuadoId,
      },
    ];

    for (const caso of casos) {
      const base = `/admin/productos/${caso.producto.idProducto}/listas-precio`;

      await http
        .post(base)
        .set(auth(tokenAdmin))
        .send(payloadLista('Bloqueada'))
        .expect(409);
      await http
        .patch(`${base}/${caso.lista}`)
        .set(auth(tokenAdmin))
        .send({ orden: 1 })
        .expect(409);
      await http
        .patch(`${base}/${caso.lista}/estado`)
        .set(auth(tokenAdmin))
        .send({ estado: 'Activo' })
        .expect(409);
      await http
        .post(`${base}/${caso.lista}/precios`)
        .set(auth(tokenAdmin))
        .send(payloadPrecio(presInactivoId, '1.0000'))
        .expect(409);
      await http
        .patch(`${base}/${caso.lista}/precios/${caso.precio}`)
        .set(auth(tokenAdmin))
        .send({ precioUnitario: '2.0000' })
        .expect(409);
      await http
        .patch(`${base}/${caso.lista}/precios/${caso.precio}/estado`)
        .set(auth(tokenAdmin))
        .send({ estado: 'Activo' })
        .expect(409);
    }
  });

  it('rechaza PUT y DELETE con 404', async () => {
    const base = `/admin/productos/${productoListas.idProducto}/listas-precio`;
    const principal = productoListas.idListaPrincipal;

    await http.put(base).set(auth(tokenAdmin)).send({}).expect(404);
    await http.delete(base).set(auth(tokenAdmin)).expect(404);
    await http.put(`${base}/${principal}`).set(auth(tokenAdmin)).send({}).expect(404);
    await http.delete(`${base}/${principal}`).set(auth(tokenAdmin)).expect(404);
    await http.put(`${base}/${principal}/estado`).set(auth(tokenAdmin)).send({}).expect(404);
    await http.delete(`${base}/${principal}/estado`).set(auth(tokenAdmin)).expect(404);
    await http.put(`${base}/${principal}/precios`).set(auth(tokenAdmin)).send({}).expect(404);
    await http.delete(`${base}/${principal}/precios`).set(auth(tokenAdmin)).expect(404);
    await http.put(`${base}/${principal}/precios/1`).set(auth(tokenAdmin)).send({}).expect(404);
    await http.delete(`${base}/${principal}/precios/1`).set(auth(tokenAdmin)).expect(404);
    await http
      .put(`${base}/${principal}/precios/1/estado`)
      .set(auth(tokenAdmin))
      .send({})
      .expect(404);
    await http.delete(`${base}/${principal}/precios/1/estado`).set(auth(tokenAdmin)).expect(404);
  });

  it('serializa dos POST con el mismo nombre sin distinguir mayúsculas: 201 + 409', async () => {
    const base = `/admin/productos/${productoRaceLista.idProducto}/listas-precio`;
    const [res1, res2] = await Promise.all([
      http.post(base).set(auth(tokenAdmin)).send(payloadLista('Color')),
      http.post(base).set(auth(tokenAdmin)).send(payloadLista('color')),
    ]);

    expect([res1.status, res2.status].sort()).toEqual([201, 409]);
  });

  it('serializa dos POST del mismo par lista x presentación: 201 + 409', async () => {
    const base = `/admin/productos/${productoRacePrecio.idProducto}/listas-precio`;
    const payload = payloadPrecio(presRacePrecioId, '0.7500');
    const [res1, res2] = await Promise.all([
      http.post(`${base}/${listaRacePrecioId}/precios`).set(auth(tokenAdmin)).send(payload),
      http.post(`${base}/${listaRacePrecioId}/precios`).set(auth(tokenAdmin)).send(payload),
    ]);

    expect([res1.status, res2.status].sort()).toEqual([201, 409]);
  });

  it('serializa la carrera entre quitar un precio de la principal y activar o crear una presentación', async () => {
    const idProducto = productoRaceCobertura.idProducto;
    const principal = productoRaceCobertura.idListaPrincipal;
    const precios = `/admin/productos/${idProducto}/listas-precio`;
    const presentaciones = `/admin/productos/${idProducto}/presentaciones`;
    const MENSAJE_COBERTURA =
      'No se puede quitar el precio de la lista principal de una presentación activa.';

    const quitarPrecioPrincipal = () =>
      http
        .patch(`${precios}/${principal}/precios/${precioRaceActivaId}/estado`)
        .set(auth(tokenAdmin))
        .send({ estado: 'Inactivo' });

    async function coberturaPrincipalIntacta() {
      const activas = await prisma.presentacion.findMany({
        where: { idProducto, estado: EstadoGenerico.Activo },
        select: {
          idPresentacion: true,
          precios: {
            where: { idListaPrecio: principal, estado: EstadoGenerico.Activo },
            select: { idPrecio: true },
          },
        },
      });
      expect(activas.length).toBeGreaterThan(0);
      for (const fila of activas) {
        expect(fila.precios).toHaveLength(1);
      }

      const precioPrincipal = await prisma.precioPresentacion.findUniqueOrThrow({
        where: { idPrecio: precioRaceActivaId },
        select: { estado: true, precioUnitario: true },
      });
      expect(precioPrincipal.estado).toBe(EstadoGenerico.Activo);
      expect(precioPrincipal.precioUnitario.toString()).toBe('10');
    }

    for (let intento = 1; intento <= 3; intento += 1) {
      const inactiva = await crearPresentacionDirecta(
        productoRaceCobertura,
        `Inactiva Carrera ${intento}-${sufijo}`,
        { estado: EstadoGenerico.Inactivo },
      );

      const [activacion, quitar1] = await Promise.all([
        http
          .patch(`${presentaciones}/${inactiva.idPresentacion}/estado`)
          .set(auth(tokenAdmin))
          .send({ estado: EstadoGenerico.Activo, precioPrincipal: '12.5000' }),
        quitarPrecioPrincipal(),
      ]);

      expect([activacion.status, quitar1.status].sort()).toEqual([200, 409]);
      expect(activacion.body.data.estado).toBe(EstadoGenerico.Activo);
      expect(activacion.body.data.estadoPrecioPrincipal).toBe(EstadoGenerico.Activo);
      expect(quitar1.body.message).toBe(MENSAJE_COBERTURA);
      await coberturaPrincipalIntacta();

      const nombreCreada = `Creada Carrera ${intento}-${sufijo}`;
      const [creacion, quitar2] = await Promise.all([
        http.post(presentaciones).set(auth(tokenAdmin)).send({
          nombre: nombreCreada,
          unidadesReferencia: 100,
          salto: 10,
          minimo: 20,
          precioPrincipal: '9.9000',
        }),
        quitarPrecioPrincipal(),
      ]);

      expect([creacion.status, quitar2.status].sort()).toEqual([201, 409]);
      expect(creacion.body.data.estado).toBe(EstadoGenerico.Activo);
      expect(creacion.body.data.estadoPrecioPrincipal).toBe(EstadoGenerico.Activo);
      expect(quitar2.body.message).toBe(MENSAJE_COBERTURA);

      const creada = await prisma.presentacion.findFirstOrThrow({
        where: { idProducto, nombre: nombreCreada },
        select: {
          estado: true,
          precios: {
            where: { idListaPrecio: principal },
            select: { estado: true, precioUnitario: true },
          },
        },
      });
      expect(creada.estado).toBe(EstadoGenerico.Activo);
      expect(creada.precios).toHaveLength(1);
      expect(creada.precios[0].estado).toBe(EstadoGenerico.Activo);
      expect(creada.precios[0].precioUnitario.toString()).toBe('9.9');
      await coberturaPrincipalIntacta();
    }

    const activa = await prisma.presentacion.findUniqueOrThrow({
      where: { idPresentacion: presRaceActivaId },
      select: { estado: true },
    });
    expect(activa.estado).toBe(EstadoGenerico.Activo);
  });

  it('provoca el trigger real trg_lista_precio_principal_no_desactivar (SQL directo)', async () => {
    await expect(
      prisma.$executeRaw`
        UPDATE lista_precio
           SET estado = 'Inactivo'
         WHERE id_lista_precio = ${productoTriggerLista.idListaPrincipal}
      `,
    ).rejects.toThrow(/La lista principal no se puede desactivar mientras el producto no esté Inactivo/);
  });

  it('provoca el trigger real trg_precio_cobertura_principal (SQL directo)', async () => {
    await expect(
      prisma.$executeRaw`
        UPDATE precio_presentacion
           SET estado = 'Inactivo'
         WHERE id_precio = ${precioTriggerCoberturaId}
      `,
    ).rejects.toThrow(/La lista principal debe tener precio para toda presentación activa/);
  });

  it('provoca el trigger real trg_precio_presentacion_coherencia (SQL directo)', async () => {
    await expect(
      prisma.$executeRaw`
        INSERT INTO precio_presentacion
          (id_lista_precio, id_presentacion, precio_unitario, estado)
        VALUES
          (${productoTriggerCoherencia.idListaPrincipal}, ${presOtroId}, ${'1.0000'}, 'Activo')
      `,
    ).rejects.toThrow(/La lista y la presentación del precio deben pertenecer al mismo producto/);
  });
});
