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

describeDb('Productos - presentaciones HTTP (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let prisma: PrismaService;
  let jwt: JwtService;

  const sufijo = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const JWT_SECRET = `e2e-prod-pres-${sufijo}`;

  let tokenAdmin = '';
  let tokenEmpleado = '';
  let tokenCliente = '';

  let catPadreId = 0;
  let catHojaId = 0;

  let productoBase: ProductoFixture;
  let productoPrincipal: ProductoFixture;
  let productoPatch: ProductoFixture;
  let productoReactivar: ProductoFixture;
  let productoReactivarSinPrecio: ProductoFixture;
  let productoInactivo: ProductoFixture;
  let productoDescontinuado: ProductoFixture;
  let productoTriggerHijo: ProductoFixture;
  let productoTriggerPrecio: ProductoFixture;
  let productoTriggerCobertura: ProductoFixture;
  let productoTriggerCoherencia: ProductoFixture;
  let productoListaVacia: ProductoFixture;
  let productoRaceNombre: ProductoFixture;
  let productoRacePrincipal: ProductoFixture;

  let presBolsaId = 0;
  let presCajaId = 0;
  let presPrincipal1Id = 0;
  let presSecundariaId = 0;
  let presReactivarId = 0;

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
      salto?: number;
      minimo?: number;
      precio?: string | null;
    } = {},
  ): Promise<number> {
    const estado = opciones.estado ?? EstadoGenerico.Activo;
    return prisma.$transaction(async (tx) => {
      const pres = await tx.presentacion.create({
        data: {
          idProducto: producto.idProducto,
          nombre,
          unidadesReferencia: 100,
          salto: opciones.salto ?? 10,
          minimo: opciones.minimo ?? 20,
          principal: opciones.principal ?? false,
          orden: 0,
          estado,
        },
        select: { idPresentacion: true },
      });
      if (opciones.precio !== null) {
        await tx.precioPresentacion.create({
          data: {
            idListaPrecio: producto.idListaPrincipal,
            idPresentacion: pres.idPresentacion,
            precioUnitario: new Prisma.Decimal(opciones.precio ?? '10.0000'),
            estado,
          },
        });
      }
      return pres.idPresentacion;
    });
  }

  function payloadPresentacion(nombre: string, extra: Record<string, unknown> = {}) {
    return {
      nombre,
      unidadesReferencia: 100,
      salto: 10,
      minimo: 20,
      precioPrincipal: '12.5000',
      ...extra,
    };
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
        nombre: `Cat Padre Presentaciones ${sufijo}`,
        slug: `cat-padre-presentaciones-${sufijo}`,
        estado: EstadoGenerico.Activo,
      },
      select: { idCategoria: true },
    });
    catPadreId = padre.idCategoria;

    const hoja = await prisma.categoria.create({
      data: {
        nombre: `Cat Hoja Presentaciones ${sufijo}`,
        slug: `cat-hoja-presentaciones-${sufijo}`,
        idCategoriaPadre: catPadreId,
        estado: EstadoGenerico.Activo,
      },
      select: { idCategoria: true },
    });
    catHojaId = hoja.idCategoria;

    productoBase = await crearProducto('Producto Base Presentaciones');
    productoPrincipal = await crearProducto('Producto Principal Presentaciones');
    productoPatch = await crearProducto('Producto Patch Presentaciones');
    productoReactivar = await crearProducto('Producto Reactivar Presentaciones');
    productoReactivarSinPrecio = await crearProducto('Producto Reactivar Sin Precio');
    productoInactivo = await crearProducto('Producto Inactivo Presentaciones');
    productoDescontinuado = await crearProducto('Producto Descontinuado Presentaciones');
    productoTriggerHijo = await crearProducto('Producto Trigger Hijo Presentacion');
    productoTriggerPrecio = await crearProducto('Producto Trigger Precio Presentacion');
    productoTriggerCobertura = await crearProducto('Producto Trigger Cobertura');
    productoTriggerCoherencia = await crearProducto('Producto Trigger Coherencia');
    productoListaVacia = await crearProducto('Producto Lista Vacia');
    productoRaceNombre = await crearProducto('Producto Carrera Nombre');
    productoRacePrincipal = await crearProducto('Producto Carrera Principal');

    await crearPresentacionDirecta(productoPatch, 'Presentacion Patch', {
      salto: 10,
      minimo: 20,
    });

    await crearPresentacionDirecta(productoInactivo, 'Presentacion Inactivo');
    await prisma.producto.update({
      where: { idProducto: productoInactivo.idProducto },
      data: { estado: EstadoProducto.Inactivo },
    });

    await crearPresentacionDirecta(productoDescontinuado, 'Presentacion Descontinuado');
    await prisma.producto.update({
      where: { idProducto: productoDescontinuado.idProducto },
      data: { estado: EstadoProducto.Descontinuado },
    });
  });

  afterAll(async () => {
    await app?.close();
  });

  it('requiere autenticación en todas las rutas (401)', async () => {
    await http.get(`/admin/productos/${productoBase.idProducto}/presentaciones`).expect(401);
    await http
      .post(`/admin/productos/${productoBase.idProducto}/presentaciones`)
      .send(payloadPresentacion('Sin token'))
      .expect(401);
    await http
      .patch(`/admin/productos/${productoBase.idProducto}/presentaciones/1`)
      .send({ orden: 1 })
      .expect(401);
    await http
      .patch(`/admin/productos/${productoBase.idProducto}/presentaciones/1/estado`)
      .send({ estado: 'Inactivo' })
      .expect(401);
  });

  it('rechaza CLIENTE y la escritura de EMPLEADO; EMPLEADO puede leer', async () => {
    await http
      .get(`/admin/productos/${productoBase.idProducto}/presentaciones`)
      .set(auth(tokenCliente))
      .expect(403);
    await http
      .post(`/admin/productos/${productoBase.idProducto}/presentaciones`)
      .set(auth(tokenCliente))
      .send(payloadPresentacion('Cliente'))
      .expect(403);
    await http
      .patch(`/admin/productos/${productoBase.idProducto}/presentaciones/1`)
      .set(auth(tokenCliente))
      .send({ orden: 1 })
      .expect(403);
    await http
      .patch(`/admin/productos/${productoBase.idProducto}/presentaciones/1/estado`)
      .set(auth(tokenCliente))
      .send({ estado: 'Inactivo' })
      .expect(403);

    await http
      .get(`/admin/productos/${productoBase.idProducto}/presentaciones`)
      .set(auth(tokenEmpleado))
      .expect(200);
    await http
      .post(`/admin/productos/${productoBase.idProducto}/presentaciones`)
      .set(auth(tokenEmpleado))
      .send(payloadPresentacion('Empleado'))
      .expect(403);
    await http
      .patch(`/admin/productos/${productoBase.idProducto}/presentaciones/1`)
      .set(auth(tokenEmpleado))
      .send({ orden: 1 })
      .expect(403);
    await http
      .patch(`/admin/productos/${productoBase.idProducto}/presentaciones/1/estado`)
      .set(auth(tokenEmpleado))
      .send({ estado: 'Inactivo' })
      .expect(403);
  });

  it('devuelve 404 para producto o presentación inexistente', async () => {
    await http.get('/admin/productos/9999999/presentaciones').set(auth(tokenAdmin)).expect(404);
    await http
      .post('/admin/productos/9999999/presentaciones')
      .set(auth(tokenAdmin))
      .send(payloadPresentacion('Inexistente'))
      .expect(404);
    await http
      .patch('/admin/productos/9999999/presentaciones/1')
      .set(auth(tokenAdmin))
      .send({ orden: 1 })
      .expect(404);
    await http
      .patch('/admin/productos/9999999/presentaciones/1/estado')
      .set(auth(tokenAdmin))
      .send({ estado: 'Inactivo' })
      .expect(404);

    const vacio = await http
      .get(`/admin/productos/${productoListaVacia.idProducto}/presentaciones`)
      .set(auth(tokenAdmin))
      .expect(200);
    expect(vacio.body.data).toEqual([]);

    await http
      .patch(`/admin/productos/${productoBase.idProducto}/presentaciones/9999999`)
      .set(auth(tokenAdmin))
      .send({ orden: 1 })
      .expect(404);
    await http
      .patch(`/admin/productos/${productoBase.idProducto}/presentaciones/9999999/estado`)
      .set(auth(tokenAdmin))
      .send({ estado: 'Inactivo' })
      .expect(404);
  });

  it('valida payload y reglas de presentación antes del CHECK (400)', async () => {
    const url = `/admin/productos/${productoBase.idProducto}/presentaciones`;

    await http.post(url).set(auth(tokenAdmin)).send({}).expect(400);
    await http
      .post(url)
      .set(auth(tokenAdmin))
      .send({
        nombre: 'Sin precio',
        unidadesReferencia: 100,
        salto: 10,
        minimo: 20,
      })
      .expect(400);
    await http
      .post(url)
      .set(auth(tokenAdmin))
      .send(payloadPresentacion('Precio cero', { precioPrincipal: '0.0000' }))
      .expect(400);
    await http
      .post(url)
      .set(auth(tokenAdmin))
      .send(payloadPresentacion('Precio negativo', { precioPrincipal: '-1.0000' }))
      .expect(400);
    await http
      .post(url)
      .set(auth(tokenAdmin))
      .send(payloadPresentacion('Precio largo', { precioPrincipal: '12.12345' }))
      .expect(400);
    await http
      .post(url)
      .set(auth(tokenAdmin))
      .send(payloadPresentacion('Unidades cero', { unidadesReferencia: 0 }))
      .expect(400);
    await http
      .post(url)
      .set(auth(tokenAdmin))
      .send(payloadPresentacion('Salto cero', { salto: 0 }))
      .expect(400);
    await http
      .post(url)
      .set(auth(tokenAdmin))
      .send(payloadPresentacion('Minimo cero', { minimo: 0 }))
      .expect(400);
    await http
      .post(url)
      .set(auth(tokenAdmin))
      .send(payloadPresentacion('Minimo no multiple', { salto: 6, minimo: 10 }))
      .expect(400);
    await http
      .post(url)
      .set(auth(tokenAdmin))
      .send(payloadPresentacion('Campo extra', { estado: 'Activo' }))
      .expect(400);

    const patchUrl = `/admin/productos/${productoPatch.idProducto}/presentaciones`;
    const lista = await http.get(patchUrl).set(auth(tokenAdmin)).expect(200);
    const idPresentacion = lista.body.data[0].idPresentacion as number;

    await http.patch(`${patchUrl}/${idPresentacion}`).set(auth(tokenAdmin)).send({}).expect(400);
    await http
      .patch(`${patchUrl}/${idPresentacion}`)
      .set(auth(tokenAdmin))
      .send({ estado: 'Inactivo' })
      .expect(400);
    await http
      .patch(`${patchUrl}/${idPresentacion}`)
      .set(auth(tokenAdmin))
      .send({ salto: 6 })
      .expect(400);
    await http
      .patch(`${patchUrl}/${idPresentacion}`)
      .set(auth(tokenAdmin))
      .send({ precioPrincipal: '0' })
      .expect(400);
    await http
      .patch(`${patchUrl}/${idPresentacion}/estado`)
      .set(auth(tokenAdmin))
      .send({ estado: 'NoExiste' })
      .expect(400);
    await http
      .patch(`${patchUrl}/${idPresentacion}/estado`)
      .set(auth(tokenAdmin))
      .send({ estado: 'Inactivo', precioPrincipal: '1.0000' })
      .expect(400);
  });

  it('crea presentaciones con su precio principal atómico (201)', async () => {
    const resBolsa = await http
      .post(`/admin/productos/${productoBase.idProducto}/presentaciones`)
      .set(auth(tokenAdmin))
      .send(
        payloadPresentacion('Bolsa x 100', {
          principal: true,
          orden: 2,
          precioPrincipal: '12.5000',
        }),
      )
      .expect(201);

    presBolsaId = resBolsa.body.data.idPresentacion;
    expect(resBolsa.body.data).toEqual(
      expect.objectContaining({
        idProducto: productoBase.idProducto,
        nombre: 'Bolsa x 100',
        unidadesReferencia: 100,
        salto: 10,
        minimo: 20,
        principal: true,
        orden: 2,
        estado: EstadoGenerico.Activo,
        estadoPrecioPrincipal: EstadoGenerico.Activo,
      }),
    );
    expect(typeof resBolsa.body.data.precioPrincipal).toBe('string');
    expect(Number(resBolsa.body.data.precioPrincipal)).toBe(12.5);
    expect(typeof resBolsa.body.data.idPrecioPrincipal).toBe('number');

    const resCaja = await http
      .post(`/admin/productos/${productoBase.idProducto}/presentaciones`)
      .set(auth(tokenAdmin))
      .send(payloadPresentacion('Caja x 200', { precioPrincipal: '0.1800' }))
      .expect(201);

    presCajaId = resCaja.body.data.idPresentacion;
    expect(resCaja.body.data.principal).toBe(false);
    expect(Number(resCaja.body.data.precioPrincipal)).toBe(0.18);

    const precios = await prisma.precioPresentacion.findMany({
      where: { idPresentacion: { in: [presBolsaId, presCajaId] } },
      select: { idListaPrecio: true, estado: true },
    });
    expect(precios).toHaveLength(2);
    expect(precios.every((p) => p.idListaPrecio === productoBase.idListaPrincipal)).toBe(true);
    expect(precios.every((p) => p.estado === EstadoGenerico.Activo)).toBe(true);
  });

  it('rechaza un nombre duplicado dentro del producto (409)', async () => {
    const res = await http
      .post(`/admin/productos/${productoBase.idProducto}/presentaciones`)
      .set(auth(tokenAdmin))
      .send(payloadPresentacion('Bolsa x 100'))
      .expect(409);

    expect(res.body.message).toContain('presentación');
  });

  it('rechaza una segunda presentación principal activa (409)', async () => {
    const primera = await http
      .post(`/admin/productos/${productoPrincipal.idProducto}/presentaciones`)
      .set(auth(tokenAdmin))
      .send(payloadPresentacion('Principal 1', { principal: true }))
      .expect(201);
    presPrincipal1Id = primera.body.data.idPresentacion;

    const res = await http
      .post(`/admin/productos/${productoPrincipal.idProducto}/presentaciones`)
      .set(auth(tokenAdmin))
      .send(payloadPresentacion('Principal 2', { principal: true }))
      .expect(409);

    expect(res.body.message).toContain('principal activa');
  });

  it('lista las presentaciones ordenadas con su precio principal', async () => {
    const res = await medir('GET /admin/productos/:id/presentaciones', async () =>
      http
        .get(`/admin/productos/${productoBase.idProducto}/presentaciones`)
        .set(auth(tokenEmpleado))
        .expect(200),
    );

    expect(res.body.data).toHaveLength(2);
    expect(res.body.data.map((fila: { nombre: string }) => fila.nombre)).toEqual([
      'Caja x 200',
      'Bolsa x 100',
    ]);
    expect(
      res.body.data.every(
        (fila: { precioPrincipal: string }) => typeof fila.precioPrincipal === 'string',
      ),
    ).toBe(true);
  });

  it('actualiza datos y precio principal en una sola petición (200)', async () => {
    const url = `/admin/productos/${productoBase.idProducto}/presentaciones/${presCajaId}`;

    const res = await http
      .patch(url)
      .set(auth(tokenAdmin))
      .send({
        nombre: 'Caja x 250',
        unidadesReferencia: 250,
        salto: 5,
        minimo: 25,
        orden: 1,
        precioPrincipal: '9.9900',
      })
      .expect(200);

    expect(res.body.data).toEqual(
      expect.objectContaining({
        nombre: 'Caja x 250',
        unidadesReferencia: 250,
        salto: 5,
        minimo: 25,
        orden: 1,
        estadoPrecioPrincipal: EstadoGenerico.Activo,
      }),
    );
    expect(Number(res.body.data.precioPrincipal)).toBe(9.99);

    const soloOrden = await http.patch(url).set(auth(tokenAdmin)).send({ orden: 5 }).expect(200);
    expect(soloOrden.body.data.orden).toBe(5);
    expect(Number(soloOrden.body.data.precioPrincipal)).toBe(9.99);

    const soloPrecio = await http
      .patch(url)
      .set(auth(tokenAdmin))
      .send({ precioPrincipal: '8.0000' })
      .expect(200);
    expect(Number(soloPrecio.body.data.precioPrincipal)).toBe(8);
  });

  it('marca y desmarca la presentación principal (PATCH 200/409)', async () => {
    const base = `/admin/productos/${productoPrincipal.idProducto}/presentaciones`;
    const secundaria = await http
      .post(base)
      .set(auth(tokenAdmin))
      .send(payloadPresentacion('Secundaria'))
      .expect(201);
    presSecundariaId = secundaria.body.data.idPresentacion;

    await http
      .patch(`${base}/${presPrincipal1Id}`)
      .set(auth(tokenAdmin))
      .send({ principal: false })
      .expect(200);

    const promovida = await http
      .patch(`${base}/${presSecundariaId}`)
      .set(auth(tokenAdmin))
      .send({ principal: true })
      .expect(200);
    expect(promovida.body.data.principal).toBe(true);

    const conflicto = await http
      .patch(`${base}/${presPrincipal1Id}`)
      .set(auth(tokenAdmin))
      .send({ principal: true })
      .expect(409);
    expect(conflicto.body.message).toContain('principal activa');
  });

  it('desactiva la presentación y cascada su precio (200)', async () => {
    const creada = await http
      .post(`/admin/productos/${productoReactivar.idProducto}/presentaciones`)
      .set(auth(tokenAdmin))
      .send(payloadPresentacion('Reactivar'))
      .expect(201);
    presReactivarId = creada.body.data.idPresentacion;

    const inactiva = await http
      .patch(
        `/admin/productos/${productoReactivar.idProducto}/presentaciones/${presReactivarId}/estado`,
      )
      .set(auth(tokenAdmin))
      .send({ estado: 'Inactivo' })
      .expect(200);

    expect(inactiva.body.data.estado).toBe(EstadoGenerico.Inactivo);
    expect(inactiva.body.data.estadoPrecioPrincipal).toBe(EstadoGenerico.Inactivo);

    const precio = await prisma.precioPresentacion.findFirstOrThrow({
      where: { idPresentacion: presReactivarId },
      select: { estado: true },
    });
    expect(precio.estado).toBe(EstadoGenerico.Inactivo);
  });

  it('reactiva la presentación y su precio existente (200)', async () => {
    const activa = await http
      .patch(
        `/admin/productos/${productoReactivar.idProducto}/presentaciones/${presReactivarId}/estado`,
      )
      .set(auth(tokenAdmin))
      .send({ estado: 'Activo' })
      .expect(200);

    expect(activa.body.data.estado).toBe(EstadoGenerico.Activo);
    expect(activa.body.data.estadoPrecioPrincipal).toBe(EstadoGenerico.Activo);

    const precio = await prisma.precioPresentacion.findFirstOrThrow({
      where: { idPresentacion: presReactivarId },
      select: { estado: true },
    });
    expect(precio.estado).toBe(EstadoGenerico.Activo);
  });

  it('exige precioPrincipal al reactivar una presentación sin precio (409/200)', async () => {
    const insertada = await prisma.$queryRaw<{ id_presentacion: number }[]>`
      INSERT INTO presentacion
        (id_producto, nombre, unidades_referencia, salto, minimo, principal, orden, estado)
      VALUES
        (${productoReactivarSinPrecio.idProducto}, ${'Sin precio'}, 100, 10, 20, false, 0, 'Inactivo')
      RETURNING id_presentacion
    `;
    const idPresentacion = insertada[0].id_presentacion;

    const sinPrecio = await http
      .patch(
        `/admin/productos/${productoReactivarSinPrecio.idProducto}/presentaciones/${idPresentacion}/estado`,
      )
      .set(auth(tokenAdmin))
      .send({ estado: 'Activo' })
      .expect(409);
    expect(sinPrecio.body.message).toContain('no tiene precio');

    const conPrecio = await http
      .patch(
        `/admin/productos/${productoReactivarSinPrecio.idProducto}/presentaciones/${idPresentacion}/estado`,
      )
      .set(auth(tokenAdmin))
      .send({ estado: 'Activo', precioPrincipal: '5.0000' })
      .expect(200);

    expect(conPrecio.body.data.estado).toBe(EstadoGenerico.Activo);
    expect(conPrecio.body.data.estadoPrecioPrincipal).toBe(EstadoGenerico.Activo);
    expect(Number(conPrecio.body.data.precioPrincipal)).toBe(5);
  });

  it('rechaza editar presentaciones de un producto inactivo o descontinuado (409)', async () => {
    for (const producto of [productoInactivo, productoDescontinuado]) {
      const lista = await http
        .get(`/admin/productos/${producto.idProducto}/presentaciones`)
        .set(auth(tokenAdmin))
        .expect(200);
      const idPresentacion = lista.body.data[0].idPresentacion as number;

      await http
        .post(`/admin/productos/${producto.idProducto}/presentaciones`)
        .set(auth(tokenAdmin))
        .send(payloadPresentacion('Bloqueada'))
        .expect(409);
      await http
        .patch(`/admin/productos/${producto.idProducto}/presentaciones/${idPresentacion}`)
        .set(auth(tokenAdmin))
        .send({ orden: 1 })
        .expect(409);
      await http
        .patch(`/admin/productos/${producto.idProducto}/presentaciones/${idPresentacion}/estado`)
        .set(auth(tokenAdmin))
        .send({ estado: 'Activo' })
        .expect(409);
    }
  });

  it('serializa dos POST con el mismo nombre: exactamente un 201 y un 409', async () => {
    const payload = payloadPresentacion('Carrera nombre');
    const [res1, res2] = await Promise.all([
      http
        .post(`/admin/productos/${productoRaceNombre.idProducto}/presentaciones`)
        .set(auth(tokenAdmin))
        .send(payload),
      http
        .post(`/admin/productos/${productoRaceNombre.idProducto}/presentaciones`)
        .set(auth(tokenAdmin))
        .send(payload),
    ]);

    expect([res1.status, res2.status].sort()).toEqual([201, 409]);
  });

  it('serializa dos POST principales: exactamente un 201 y un 409', async () => {
    const [res1, res2] = await Promise.all([
      http
        .post(`/admin/productos/${productoRacePrincipal.idProducto}/presentaciones`)
        .set(auth(tokenAdmin))
        .send(payloadPresentacion('Carrera principal A', { principal: true })),
      http
        .post(`/admin/productos/${productoRacePrincipal.idProducto}/presentaciones`)
        .set(auth(tokenAdmin))
        .send(payloadPresentacion('Carrera principal B', { principal: true })),
    ]);

    expect([res1.status, res2.status].sort()).toEqual([201, 409]);
  });

  it('rechaza PUT y DELETE con 404', async () => {
    await http
      .put(`/admin/productos/${productoBase.idProducto}/presentaciones`)
      .set(auth(tokenAdmin))
      .send({})
      .expect(404);
    await http
      .delete(`/admin/productos/${productoBase.idProducto}/presentaciones`)
      .set(auth(tokenAdmin))
      .expect(404);
    await http
      .put(`/admin/productos/${productoBase.idProducto}/presentaciones/${presBolsaId}`)
      .set(auth(tokenAdmin))
      .send({})
      .expect(404);
    await http
      .delete(`/admin/productos/${productoBase.idProducto}/presentaciones/${presBolsaId}`)
      .set(auth(tokenAdmin))
      .expect(404);
  });

  it('provoca el trigger real trg_presentacion_hijo_activo (SQL directo)', async () => {
    const creada = await http
      .post(`/admin/productos/${productoTriggerHijo.idProducto}/presentaciones`)
      .set(auth(tokenAdmin))
      .send(payloadPresentacion('Trigger hijo'))
      .expect(201);

    await prisma.producto.update({
      where: { idProducto: productoTriggerHijo.idProducto },
      data: { estado: EstadoProducto.Inactivo },
    });

    await expect(
      prisma.$executeRaw`
        UPDATE presentacion
           SET estado = 'Activo'
         WHERE id_presentacion = ${creada.body.data.idPresentacion}
      `,
    ).rejects.toThrow(/No se puede activar un registro bajo un producto inactivo o descontinuado/);
  });

  it('provoca el trigger real trg_precio_padre_activo (SQL directo)', async () => {
    const creada = await http
      .post(`/admin/productos/${productoTriggerPrecio.idProducto}/presentaciones`)
      .set(auth(tokenAdmin))
      .send(payloadPresentacion('Trigger precio'))
      .expect(201);

    await http
      .patch(
        `/admin/productos/${productoTriggerPrecio.idProducto}/presentaciones/${creada.body.data.idPresentacion}/estado`,
      )
      .set(auth(tokenAdmin))
      .send({ estado: 'Inactivo' })
      .expect(200);

    await expect(
      prisma.$executeRaw`
        UPDATE precio_presentacion
           SET estado = 'Activo'
         WHERE id_presentacion = ${creada.body.data.idPresentacion}
      `,
    ).rejects.toThrow(/No se puede activar un precio bajo una lista o presentación inactiva/);
  });

  it('provoca el trigger real trg_presentacion_cobertura_principal (SQL directo)', async () => {
    await expect(
      prisma.$executeRaw`
        INSERT INTO presentacion
          (id_producto, nombre, unidades_referencia, salto, minimo, principal, orden, estado)
        VALUES
          (${productoTriggerCobertura.idProducto}, ${'Cobertura'}, 100, 10, 20, false, 0, 'Activo')
      `,
    ).rejects.toThrow(/La lista principal debe tener precio para toda presentación activa/);
  });

  it('provoca el trigger real trg_precio_presentacion_coherencia (SQL directo)', async () => {
    const creada = await http
      .post(`/admin/productos/${productoTriggerCoherencia.idProducto}/presentaciones`)
      .set(auth(tokenAdmin))
      .send(payloadPresentacion('Coherencia'))
      .expect(201);

    await expect(
      prisma.$executeRaw`
        INSERT INTO precio_presentacion
          (id_lista_precio, id_presentacion, precio_unitario, estado)
        VALUES
          (${productoListaVacia.idListaPrincipal}, ${creada.body.data.idPresentacion}, ${'1.0000'}, 'Activo')
      `,
    ).rejects.toThrow(/La lista y la presentación del precio deben pertenecer al mismo producto/);
  });
});
