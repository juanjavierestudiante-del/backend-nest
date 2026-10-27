import { type INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { EstadoGenerico, EstadoProducto, RolUsuario } from '@prisma/client';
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

describeDb('Productos - variantes HTTP (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let prisma: PrismaService;
  let jwt: JwtService;

  const sufijo = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const JWT_SECRET = `e2e-prod-variantes-${sufijo}`;

  let tokenAdmin = '';
  let tokenEmpleado = '';
  let tokenCliente = '';

  let catPadreId = 0;
  let catHojaId = 0;

  let attrColorId = 0;
  let valorRojoId = 0;
  let valorAzulId = 0;
  let valorGrisId = 0;
  let valorManualId = 0;
  let valorOtroId = 0;

  let marcaActivaId = 0;
  let marcaInactivaId = 0;

  let productoBase: ProductoFixture;
  let productoValidaciones: ProductoFixture;
  let productoBarcode: ProductoFixture;
  let productoSinAtributo: ProductoFixture;
  let productoOtro: ProductoFixture;
  let productoInactivo: ProductoFixture;
  let productoDescontinuado: ProductoFixture;
  let productoRaceSku: ProductoFixture;
  let productoRaceValor: ProductoFixture;
  let productoReactivacion: ProductoFixture;

  let listaSecundariaId = 0;
  let listaInactivaValidacionesId = 0;
  let listaOtroId = 0;

  let varianteRojoId = 0;
  let varianteAzulId = 0;
  let varianteInactivoId = 0;
  let varianteDescontinuadoId = 0;
  let varianteReactivacionId = 0;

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
    opciones: {
      idAtributoPrincipal?: number | null;
      estado?: EstadoProducto;
    } = {},
  ): Promise<ProductoFixture> {
    const creado = await prisma.producto.create({
      data: {
        idCategoria: catHojaId,
        idAtributoPrincipal: opciones.idAtributoPrincipal ?? null,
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
    if (opciones.estado !== undefined && opciones.estado !== EstadoProducto.Borrador) {
      await prisma.producto.update({
        where: { idProducto: creado.idProducto },
        data: { estado: opciones.estado },
      });
    }
    return { idProducto: creado.idProducto, idListaPrincipal: fila.idListaPrincipal };
  }

  async function crearListaDirecta(
    producto: ProductoFixture,
    nombre: string,
    estado: EstadoGenerico = EstadoGenerico.Activo,
  ): Promise<number> {
    const lista = await prisma.listaPrecio.create({
      data: { idProducto: producto.idProducto, nombre, orden: 1, estado },
      select: { idListaPrecio: true },
    });
    return lista.idListaPrecio;
  }

  async function crearVarianteDirecta(
    producto: ProductoFixture,
    idValor: number,
  ): Promise<number> {
    const variante = await prisma.productoVariante.create({
      data: {
        idProducto: producto.idProducto,
        idValor,
        idListaPrecio: producto.idListaPrincipal,
        sku: '',
      },
      select: { idVariante: true },
    });
    return variante.idVariante;
  }

  function payloadVariante(extra: Record<string, unknown> = {}) {
    return { idValor: valorRojoId, ...extra };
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
        nombre: `Cat Padre Variantes ${sufijo}`,
        slug: `cat-padre-variantes-${sufijo}`,
        estado: EstadoGenerico.Activo,
      },
      select: { idCategoria: true },
    });
    catPadreId = padre.idCategoria;

    const hoja = await prisma.categoria.create({
      data: {
        nombre: `Cat Hoja Variantes ${sufijo}`,
        slug: `cat-hoja-variantes-${sufijo}`,
        idCategoriaPadre: catPadreId,
        estado: EstadoGenerico.Activo,
      },
      select: { idCategoria: true },
    });
    catHojaId = hoja.idCategoria;

    const attrColor = await prisma.atributo.create({
      data: {
        nombre: `Color Variantes ${sufijo}`,
        tipo: 'TEXTO',
        tipoVisualizacion: 'color',
        estado: EstadoGenerico.Activo,
      },
      select: { idAtributo: true },
    });
    attrColorId = attrColor.idAtributo;

    const attrMaterial = await prisma.atributo.create({
      data: {
        nombre: `Material Variantes ${sufijo}`,
        tipo: 'TEXTO',
        tipoVisualizacion: 'text',
        estado: EstadoGenerico.Activo,
      },
      select: { idAtributo: true },
    });

    const rojo = await prisma.valorAtributo.create({
      data: { idAtributo: attrColorId, valor: `Rojo ${sufijo}`, visualValue: '#FF0000' },
      select: { idValor: true },
    });
    valorRojoId = rojo.idValor;

    const azul = await prisma.valorAtributo.create({
      data: { idAtributo: attrColorId, valor: `Azul ${sufijo}`, visualValue: '#0000FF' },
      select: { idValor: true },
    });
    valorAzulId = azul.idValor;

    const gris = await prisma.valorAtributo.create({
      data: {
        idAtributo: attrColorId,
        valor: `Gris ${sufijo}`,
        visualValue: '#999999',
        estado: EstadoGenerico.Inactivo,
      },
      select: { idValor: true },
    });
    valorGrisId = gris.idValor;

    const manual = await prisma.valorAtributo.create({
      data: { idAtributo: attrColorId, valor: `Manual ${sufijo}` },
      select: { idValor: true },
    });
    valorManualId = manual.idValor;

    const otro = await prisma.valorAtributo.create({
      data: { idAtributo: attrMaterial.idAtributo, valor: `Algodon ${sufijo}` },
      select: { idValor: true },
    });
    valorOtroId = otro.idValor;

    const marcaActiva = await prisma.marca.create({
      data: { nombre: `Marca Activa ${sufijo}`, estado: EstadoGenerico.Activo },
      select: { idMarca: true },
    });
    marcaActivaId = marcaActiva.idMarca;

    const marcaInactiva = await prisma.marca.create({
      data: { nombre: `Marca Inactiva ${sufijo}`, estado: EstadoGenerico.Inactivo },
      select: { idMarca: true },
    });
    marcaInactivaId = marcaInactiva.idMarca;

    productoBase = await crearProducto('Producto Variantes Base', {
      idAtributoPrincipal: attrColorId,
    });
    listaSecundariaId = await crearListaDirecta(productoBase, 'Mayorista');

    productoValidaciones = await crearProducto('Producto Variantes Validaciones', {
      idAtributoPrincipal: attrColorId,
    });
    listaInactivaValidacionesId = await crearListaDirecta(
      productoValidaciones,
      'Lista Inactiva Validaciones',
      EstadoGenerico.Inactivo,
    );
    productoBarcode = await crearProducto('Producto Variantes Barcode', {
      idAtributoPrincipal: attrColorId,
    });
    productoSinAtributo = await crearProducto('Producto Variantes Sin Atributo');

    productoOtro = await crearProducto('Producto Variantes Otro', {
      idAtributoPrincipal: attrColorId,
    });
    listaOtroId = productoOtro.idListaPrincipal;

    productoInactivo = await crearProducto('Producto Variantes Inactivo', {
      idAtributoPrincipal: attrColorId,
    });
    varianteInactivoId = await crearVarianteDirecta(productoInactivo, valorRojoId);
    await prisma.producto.update({
      where: { idProducto: productoInactivo.idProducto },
      data: { estado: EstadoProducto.Inactivo },
    });

    productoDescontinuado = await crearProducto('Producto Variantes Descontinuado', {
      idAtributoPrincipal: attrColorId,
    });
    varianteDescontinuadoId = await crearVarianteDirecta(productoDescontinuado, valorRojoId);
    await prisma.producto.update({
      where: { idProducto: productoDescontinuado.idProducto },
      data: { estado: EstadoProducto.Descontinuado },
    });

    productoRaceSku = await crearProducto('Producto Variantes Carrera SKU', {
      idAtributoPrincipal: attrColorId,
    });
    productoRaceValor = await crearProducto('Producto Variantes Carrera Valor', {
      idAtributoPrincipal: attrColorId,
    });

    productoReactivacion = await crearProducto('Producto Variantes Reactivacion', {
      idAtributoPrincipal: attrColorId,
    });
    varianteReactivacionId = await crearVarianteDirecta(productoReactivacion, valorRojoId);
    await prisma.productoVariante.update({
      where: { idVariante: varianteReactivacionId },
      data: { estado: EstadoGenerico.Inactivo },
    });
  });

  afterAll(async () => {
    await app?.close();
  });

  it('requiere autenticación en todas las rutas (401)', async () => {
    const base = `/admin/productos/${productoBase.idProducto}/variantes`;
    await http.get(base).expect(401);
    await http.post(base).send(payloadVariante()).expect(401);
    await http.patch(`${base}/1`).send({ peso: '1.00' }).expect(401);
    await http.patch(`${base}/1/estado`).send({ estado: 'Inactivo' }).expect(401);
  });

  it('rechaza CLIENTE y la escritura de EMPLEADO; EMPLEADO puede leer', async () => {
    const base = `/admin/productos/${productoBase.idProducto}/variantes`;
    await http.get(base).set(auth(tokenCliente)).expect(403);
    await http.post(base).set(auth(tokenCliente)).send(payloadVariante()).expect(403);
    await http.patch(`${base}/1`).set(auth(tokenCliente)).send({ peso: '1.00' }).expect(403);
    await http
      .patch(`${base}/1/estado`)
      .set(auth(tokenCliente))
      .send({ estado: 'Inactivo' })
      .expect(403);

    await http.get(base).set(auth(tokenEmpleado)).expect(200);
    await http.post(base).set(auth(tokenEmpleado)).send(payloadVariante()).expect(403);
    await http.patch(`${base}/1`).set(auth(tokenEmpleado)).send({ peso: '1.00' }).expect(403);
    await http
      .patch(`${base}/1/estado`)
      .set(auth(tokenEmpleado))
      .send({ estado: 'Inactivo' })
      .expect(403);
  });

  it('devuelve 404 para producto, variante, valor, lista o marca inexistente', async () => {
    const base = `/admin/productos/${productoBase.idProducto}/variantes`;

    await http.get('/admin/productos/9999999/variantes').set(auth(tokenAdmin)).expect(404);
    await http
      .post('/admin/productos/9999999/variantes')
      .set(auth(tokenAdmin))
      .send(payloadVariante())
      .expect(404);
    await http
      .patch('/admin/productos/9999999/variantes/1')
      .set(auth(tokenAdmin))
      .send({ peso: '1.00' })
      .expect(404);
    await http
      .patch('/admin/productos/9999999/variantes/1/estado')
      .set(auth(tokenAdmin))
      .send({ estado: 'Inactivo' })
      .expect(404);

    await http
      .patch(`${base}/9999999`)
      .set(auth(tokenAdmin))
      .send({ peso: '1.00' })
      .expect(404);
    await http
      .patch(`${base}/9999999/estado`)
      .set(auth(tokenAdmin))
      .send({ estado: 'Inactivo' })
      .expect(404);

    await http
      .post(base)
      .set(auth(tokenAdmin))
      .send(payloadVariante({ idValor: 9999999 }))
      .expect(404);
    await http
      .post(base)
      .set(auth(tokenAdmin))
      .send(payloadVariante({ idListaPrecio: 9999999 }))
      .expect(404);
    await http
      .post(base)
      .set(auth(tokenAdmin))
      .send(payloadVariante({ idMarca: 9999999 }))
      .expect(404);
    await http
      .post(base)
      .set(auth(tokenAdmin))
      .send(payloadVariante({ idListaPrecio: listaOtroId }))
      .expect(404);
  });

  it('valida payloads y campos no editables antes de la base de datos (400)', async () => {
    const base = `/admin/productos/${productoBase.idProducto}/variantes`;

    await http.post(base).set(auth(tokenAdmin)).send({}).expect(400);
    await http
      .post(base)
      .set(auth(tokenAdmin))
      .send(payloadVariante({ idValor: 0 }))
      .expect(400);
    await http
      .post(base)
      .set(auth(tokenAdmin))
      .send(payloadVariante({ sku: 'P00001-001' }))
      .expect(400);
    await http
      .post(base)
      .set(auth(tokenAdmin))
      .send(payloadVariante({ idMarca: 'x' }))
      .expect(400);
    await http
      .post(base)
      .set(auth(tokenAdmin))
      .send(payloadVariante({ peso: '1.234' }))
      .expect(400);
    await http
      .post(base)
      .set(auth(tokenAdmin))
      .send(payloadVariante({ codigoBarras: 'x'.repeat(101) }))
      .expect(400);
    await http
      .post(base)
      .set(auth(tokenAdmin))
      .send(payloadVariante({ campoExtra: true }))
      .expect(400);

    await http.patch(`${base}/1`).set(auth(tokenAdmin)).send({}).expect(400);
    await http
      .patch(`${base}/1`)
      .set(auth(tokenAdmin))
      .send({ idValor: valorAzulId })
      .expect(400);
    await http.patch(`${base}/1`).set(auth(tokenAdmin)).send({ sku: '' }).expect(400);
    await http
      .patch(`${base}/1`)
      .set(auth(tokenAdmin))
      .send({ estado: 'Inactivo' })
      .expect(400);
    await http.patch(`${base}/1/estado`).set(auth(tokenAdmin)).send({}).expect(400);
    await http
      .patch(`${base}/1/estado`)
      .set(auth(tokenAdmin))
      .send({ estado: 'NoExiste' })
      .expect(400);
  });

  it('crea la primera variante con lista principal, SKU e inventario 0 (201)', async () => {
    const base = `/admin/productos/${productoBase.idProducto}/variantes`;
    const res = await http
      .post(base)
      .set(auth(tokenAdmin))
      .send(payloadVariante({ sku: '' }))
      .expect(201);

    varianteRojoId = res.body.data.idVariante;
    expect(res.body.data).toEqual(
      expect.objectContaining({
        idProducto: productoBase.idProducto,
        idValor: valorRojoId,
        valor: `Rojo ${sufijo}`,
        idListaPrecio: productoBase.idListaPrincipal,
        listaPrecioNombre: 'Principal',
        idMarca: null,
        marcaNombre: null,
        codigoBarras: null,
        peso: null,
        estado: EstadoGenerico.Activo,
      }),
    );
    expect(res.body.data.sku).toMatch(/^P\d{5}-001$/);

    const fila = await prisma.productoVariante.findUniqueOrThrow({
      where: { idVariante: varianteRojoId },
      select: {
        sku: true,
        inventario: { select: { stockActual: true, stockMinimo: true } },
      },
    });
    expect(fila.sku).toBe(res.body.data.sku);
    expect(fila.inventario).toEqual({ stockActual: 0, stockMinimo: 0 });
  });

  it('crea una variante con lista secundaria, marca, código y peso (201)', async () => {
    const base = `/admin/productos/${productoBase.idProducto}/variantes`;
    const res = await http
      .post(base)
      .set(auth(tokenAdmin))
      .send(
        payloadVariante({
          idValor: valorAzulId,
          idListaPrecio: listaSecundariaId,
          idMarca: marcaActivaId,
          codigoBarras: `BC-${sufijo}`,
          peso: '1.25',
        }),
      )
      .expect(201);

    varianteAzulId = res.body.data.idVariante;
    expect(res.body.data).toEqual(
      expect.objectContaining({
        idValor: valorAzulId,
        idListaPrecio: listaSecundariaId,
        listaPrecioNombre: 'Mayorista',
        idMarca: marcaActivaId,
        marcaNombre: `Marca Activa ${sufijo}`,
        codigoBarras: `BC-${sufijo}`,
        peso: '1.25',
        estado: EstadoGenerico.Activo,
      }),
    );
    expect(res.body.data.sku).toMatch(/^P\d{5}-002$/);
  });

  it('lista las variantes del producto (200)', async () => {
    const base = `/admin/productos/${productoBase.idProducto}/variantes`;
    const res = await medir('GET /admin/productos/:id/variantes', async () =>
      http.get(base).set(auth(tokenEmpleado)).expect(200),
    );

    expect(res.body.data).toHaveLength(2);
    expect(res.body.data.map((fila: { valor: string }) => fila.valor)).toEqual([
      `Rojo ${sufijo}`,
      `Azul ${sufijo}`,
    ]);
  });

  it('no permite operar una variante desde otro producto (404)', async () => {
    const ajeno = `/admin/productos/${productoValidaciones.idProducto}/variantes`;
    await http
      .patch(`${ajeno}/${varianteRojoId}`)
      .set(auth(tokenAdmin))
      .send({ peso: '1.00' })
      .expect(404);
    await http
      .patch(`${ajeno}/${varianteRojoId}/estado`)
      .set(auth(tokenAdmin))
      .send({ estado: 'Inactivo' })
      .expect(404);
  });

  it('rechaza un idValor repetido en el producto (409)', async () => {
    const base = `/admin/productos/${productoBase.idProducto}/variantes`;
    const res = await http
      .post(base)
      .set(auth(tokenAdmin))
      .send(payloadVariante({ idValor: valorRojoId }))
      .expect(409);
    expect(res.body.message).toContain('ya tiene una variante con ese valor');
  });

  it('rechaza valor inactivo, valor de otro atributo, marca inactiva y lista inactiva (409)', async () => {
    const base = `/admin/productos/${productoBase.idProducto}/variantes`;
    await http
      .post(base)
      .set(auth(tokenAdmin))
      .send(payloadVariante({ idValor: valorGrisId }))
      .expect(409);
    await http
      .post(base)
      .set(auth(tokenAdmin))
      .send(payloadVariante({ idValor: valorOtroId }))
      .expect(409);

    const validaciones = `/admin/productos/${productoValidaciones.idProducto}/variantes`;
    await http
      .post(validaciones)
      .set(auth(tokenAdmin))
      .send(payloadVariante({ idMarca: marcaInactivaId }))
      .expect(409);
    await http
      .post(validaciones)
      .set(auth(tokenAdmin))
      .send(payloadVariante({ idListaPrecio: listaInactivaValidacionesId }))
      .expect(409);
  });

  it('rechaza crear otra variante en un producto sin atributo principal (409)', async () => {
    const base = `/admin/productos/${productoSinAtributo.idProducto}/variantes`;
    const res = await http.post(base).set(auth(tokenAdmin)).send({}).expect(409);
    expect(res.body.message).toContain('variante única');

    const listado = await http.get(base).set(auth(tokenAdmin)).expect(200);
    expect(listado.body.data).toHaveLength(1);
    expect(listado.body.data[0].idValor).toBeNull();
    expect(listado.body.data[0].sku).toMatch(/^P\d{5}-001$/);
  });

  it('rechaza mutaciones de variantes en productos inactivo o descontinuado (409)', async () => {
    const casos = [
      { producto: productoInactivo, variante: varianteInactivoId },
      { producto: productoDescontinuado, variante: varianteDescontinuadoId },
    ];

    for (const caso of casos) {
      const base = `/admin/productos/${caso.producto.idProducto}/variantes`;
      await http
        .post(base)
        .set(auth(tokenAdmin))
        .send(payloadVariante())
        .expect(409);
      await http
        .patch(`${base}/${caso.variante}`)
        .set(auth(tokenAdmin))
        .send({ peso: '1.00' })
        .expect(409);
      await http
        .patch(`${base}/${caso.variante}/estado`)
        .set(auth(tokenAdmin))
        .send({ estado: 'Activo' })
        .expect(409);
    }
  });

  it('actualiza lista, marca, código de barras y peso (200)', async () => {
    const base = `/admin/productos/${productoBase.idProducto}/variantes`;
    const res = await http
      .patch(`${base}/${varianteRojoId}`)
      .set(auth(tokenAdmin))
      .send({
        idListaPrecio: listaSecundariaId,
        idMarca: marcaActivaId,
        codigoBarras: `ROJO-${sufijo}`,
        peso: '2.50',
      })
      .expect(200);

    expect(res.body.data).toEqual(
      expect.objectContaining({
        idListaPrecio: listaSecundariaId,
        listaPrecioNombre: 'Mayorista',
        idMarca: marcaActivaId,
        codigoBarras: `ROJO-${sufijo}`,
        peso: '2.5',
      }),
    );

    const fila = await prisma.productoVariante.findUniqueOrThrow({
      where: { idVariante: varianteRojoId },
      select: { idListaPrecio: true, idMarca: true, codigoBarras: true, peso: true },
    });
    expect(fila.idListaPrecio).toBe(listaSecundariaId);
    expect(fila.idMarca).toBe(marcaActivaId);
    expect(fila.codigoBarras).toBe(`ROJO-${sufijo}`);
    expect(fila.peso?.toString()).toBe('2.5');
  });

  it('rechaza un código de barras duplicado y permite conservar el propio (409/200)', async () => {
    const base = `/admin/productos/${productoBase.idProducto}/variantes`;
    await http
      .patch(`${base}/${varianteRojoId}`)
      .set(auth(tokenAdmin))
      .send({ codigoBarras: `BC-${sufijo}` })
      .expect(409);

    const barcode = `/admin/productos/${productoBarcode.idProducto}/variantes`;
    await http
      .post(barcode)
      .set(auth(tokenAdmin))
      .send(payloadVariante({ codigoBarras: `BC-${sufijo}` }))
      .expect(409);

    await http
      .patch(`${base}/${varianteAzulId}`)
      .set(auth(tokenAdmin))
      .send({ codigoBarras: `BC-${sufijo}` })
      .expect(200);
  });

  it('permite limpiar marca, código y peso con null (200)', async () => {
    const base = `/admin/productos/${productoBase.idProducto}/variantes`;
    const res = await http
      .patch(`${base}/${varianteRojoId}`)
      .set(auth(tokenAdmin))
      .send({ idMarca: null, codigoBarras: null, peso: null })
      .expect(200);

    expect(res.body.data.idMarca).toBeNull();
    expect(res.body.data.codigoBarras).toBeNull();
    expect(res.body.data.peso).toBeNull();
  });

  it('desactiva y reactiva una variante (200)', async () => {
    const base = `/admin/productos/${productoBase.idProducto}/variantes`;
    const inactiva = await http
      .patch(`${base}/${varianteAzulId}/estado`)
      .set(auth(tokenAdmin))
      .send({ estado: 'Inactivo' })
      .expect(200);
    expect(inactiva.body.data.estado).toBe(EstadoGenerico.Inactivo);

    const activa = await http
      .patch(`${base}/${varianteAzulId}/estado`)
      .set(auth(tokenAdmin))
      .send({ estado: 'Activo' })
      .expect(200);
    expect(activa.body.data.estado).toBe(EstadoGenerico.Activo);
  });

  it('reactiva una variante Inactiva con el producto en Borrador (200) y la rechaza con el producto Inactivo (409)', async () => {
    const borrador = `/admin/productos/${productoReactivacion.idProducto}/variantes`;
    const ok = await http
      .patch(`${borrador}/${varianteReactivacionId}/estado`)
      .set(auth(tokenAdmin))
      .send({ estado: 'Activo' })
      .expect(200);
    expect(ok.body.data.estado).toBe(EstadoGenerico.Activo);

    const inactivo = `/admin/productos/${productoInactivo.idProducto}/variantes`;
    const rechazo = await http
      .patch(`${inactivo}/${varianteInactivoId}/estado`)
      .set(auth(tokenAdmin))
      .send({ estado: 'Activo' })
      .expect(409);
    expect(rechazo.body.message).toContain('inactivo o descontinuado');
  });

  it('no activa una variante con valor o lista inactiva (409)', async () => {
    const base = `/admin/productos/${productoBase.idProducto}/variantes`;

    await http
      .patch(`${base}/${varianteAzulId}/estado`)
      .set(auth(tokenAdmin))
      .send({ estado: 'Inactivo' })
      .expect(200);
    await prisma.valorAtributo.update({
      where: { idValor: valorAzulId },
      data: { estado: EstadoGenerico.Inactivo },
    });
    const valorInactivo = await http
      .patch(`${base}/${varianteAzulId}/estado`)
      .set(auth(tokenAdmin))
      .send({ estado: 'Activo' })
      .expect(409);
    expect(valorInactivo.body.message).toContain('valor de la variante está inactivo');
    await prisma.valorAtributo.update({
      where: { idValor: valorAzulId },
      data: { estado: EstadoGenerico.Activo },
    });
    await http
      .patch(`${base}/${varianteAzulId}/estado`)
      .set(auth(tokenAdmin))
      .send({ estado: 'Activo' })
      .expect(200);

    await http
      .patch(`${base}/${varianteRojoId}/estado`)
      .set(auth(tokenAdmin))
      .send({ estado: 'Inactivo' })
      .expect(200);
    await prisma.listaPrecio.update({
      where: { idListaPrecio: listaSecundariaId },
      data: { estado: EstadoGenerico.Inactivo },
    });
    const listaInactiva = await http
      .patch(`${base}/${varianteRojoId}/estado`)
      .set(auth(tokenAdmin))
      .send({ estado: 'Activo' })
      .expect(409);
    expect(listaInactiva.body.message).toContain('lista de precio está inactiva');
    await prisma.listaPrecio.update({
      where: { idListaPrecio: listaSecundariaId },
      data: { estado: EstadoGenerico.Activo },
    });
    await http
      .patch(`${base}/${varianteRojoId}/estado`)
      .set(auth(tokenAdmin))
      .send({ estado: 'Activo' })
      .expect(200);
  });

  it('rechaza PUT y DELETE con 404', async () => {
    const base = `/admin/productos/${productoBase.idProducto}/variantes`;
    await http.put(base).set(auth(tokenAdmin)).send({}).expect(404);
    await http.delete(base).set(auth(tokenAdmin)).expect(404);
    await http.put(`${base}/${varianteRojoId}`).set(auth(tokenAdmin)).send({}).expect(404);
    await http.delete(`${base}/${varianteRojoId}`).set(auth(tokenAdmin)).expect(404);
    await http
      .put(`${base}/${varianteRojoId}/estado`)
      .set(auth(tokenAdmin))
      .send({})
      .expect(404);
    await http.delete(`${base}/${varianteRojoId}/estado`).set(auth(tokenAdmin)).expect(404);
  });

  it('serializa dos POST de valores distintos: ambas 201, SKU distintos y sin P2002', async () => {
    const base = `/admin/productos/${productoRaceSku.idProducto}/variantes`;
    const [res1, res2] = await Promise.all([
      http.post(base).set(auth(tokenAdmin)).send(payloadVariante({ idValor: valorRojoId })),
      http.post(base).set(auth(tokenAdmin)).send(payloadVariante({ idValor: valorAzulId })),
    ]);

    expect([res1.status, res2.status]).toEqual([201, 201]);
    const skus = [res1.body.data.sku, res2.body.data.sku];
    expect(new Set(skus).size).toBe(2);
    for (const sku of skus) expect(sku).toMatch(/^P\d{5}-00[12]$/);

    const filas = await prisma.productoVariante.findMany({
      where: { idProducto: productoRaceSku.idProducto },
      select: { sku: true, inventario: { select: { stockActual: true } } },
    });
    expect(filas).toHaveLength(2);
    expect(new Set(filas.map((fila) => fila.sku)).size).toBe(2);
    expect(filas.every((fila) => fila.inventario?.stockActual === 0)).toBe(true);
  });

  it('serializa dos POST del mismo idValor: 201 + 409', async () => {
    const base = `/admin/productos/${productoRaceValor.idProducto}/variantes`;
    const payload = payloadVariante({ idValor: valorRojoId });
    const [res1, res2] = await Promise.all([
      http.post(base).set(auth(tokenAdmin)).send(payload),
      http.post(base).set(auth(tokenAdmin)).send(payload),
    ]);

    expect([res1.status, res2.status].sort()).toEqual([201, 409]);

    const filas = await prisma.productoVariante.findMany({
      where: { idProducto: productoRaceValor.idProducto, idValor: valorRojoId },
      select: { idVariante: true },
    });
    expect(filas).toHaveLength(1);
  });

  it('provoca los triggers reales de coherencia de variantes (SQL directo)', async () => {
    await expect(
      prisma.$executeRaw`
        INSERT INTO producto_variante
          (id_producto, id_valor, id_lista_precio, sku)
        VALUES
          (${productoBase.idProducto}, ${valorOtroId}, ${productoBase.idListaPrincipal}, '')
      `,
    ).rejects.toThrow(/no pertenece al atributo principal del producto/);

    await expect(
      prisma.$executeRaw`
        INSERT INTO producto_variante
          (id_producto, id_valor, id_lista_precio, sku)
        VALUES
          (${productoBase.idProducto}, ${valorManualId}, ${listaOtroId}, '')
      `,
    ).rejects.toThrow(/id_lista_precio de la variante debe pertenecer al mismo producto/);

    await expect(
      prisma.$executeRaw`
        INSERT INTO producto_variante
          (id_producto, id_valor, id_lista_precio, sku)
        VALUES
          (${productoBase.idProducto}, ${valorManualId}, ${productoBase.idListaPrincipal}, 'MANUAL')
      `,
    ).rejects.toThrow(/El SKU se genera automáticamente/);

    await expect(
      prisma.$executeRaw`
        UPDATE producto_variante
           SET sku = 'P00000-999'
         WHERE id_variante = ${varianteRojoId}
      `,
    ).rejects.toThrow(/El SKU no se puede editar/);
  });
});
