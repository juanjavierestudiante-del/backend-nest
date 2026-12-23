import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { EstadoGenerico, EstadoProducto, Prisma } from '@prisma/client';
import request from 'supertest';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

const TEST_URL = process.env.TEST_DATABASE_URL;
const describeDb = TEST_URL ? describe : describe.skip;

const noopThrottlerStorage = {
  increment: () =>
    Promise.resolve({ totalHits: 0, timeToExpire: 0, isBlocked: false, timeToBlockExpire: 0 }),
};

type Consulta = { query: string; params: string; duration: number };

type Fixture = {
  idProducto: number;
  idListaPrincipal: number;
  slug: string;
  nombre: string;
  presentaciones: number[];
  variantes: number[];
};

type OpcionesProducto = {
  slug: string;
  nombre: string;
  idCategoria: number;
  idAtributoPrincipal?: number | null;
  valores?: number[];
  presentaciones?: {
    nombre: string;
    unidadesReferencia: number;
    salto: number;
    minimo: number;
    precio: string;
  }[];
  destacado?: boolean;
  imagenes?: {
    publicId: string;
    url: string;
    principal?: boolean;
    orden?: number;
    estado?: EstadoGenerico;
  }[];
  imagenesVariante?: {
    indiceVariante: number;
    publicId: string;
    url: string;
    principal?: boolean;
    orden?: number;
    estado?: EstadoGenerico;
  }[];
  listasSecundarias?: {
    nombre: string;
    orden?: number;
    precios: { indicePresentacion: number; precio: string }[];
  }[];
  activar?: boolean;
  stock?: number[];
};

const CAMPOS_PROHIBIDOS = [
  'idUsuarioDesactivo',
  'motivoDesactivacion',
  'codigoBarras',
  'peso',
  'stockMinimo',
  'stockMaximo',
  'estado',
  'passwordHash',
  'tokenHash',
];

function recolectarClaves(valor: unknown, claves = new Set<string>()): Set<string> {
  if (Array.isArray(valor)) {
    for (const item of valor) recolectarClaves(item, claves);
    return claves;
  }
  if (valor !== null && typeof valor === 'object') {
    for (const [clave, hijo] of Object.entries(valor)) {
      claves.add(clave);
      recolectarClaves(hijo, claves);
    }
  }
  return claves;
}

function slugsDe(body: { data: { slug: string }[] }): string[] {
  return body.data.map((producto) => producto.slug).sort();
}

describeDb('Catálogo público HTTP (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let prisma: PrismaService;

  const sufijo = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const JWT_SECRET = `e2e-catalogo-${sufijo}`;

  let consultas: Consulta[] = [];

  const catPadreSlug = `cat-padre-catalogo-${sufijo}`;
  const catHojaASlug = `cat-hoja-a-${sufijo}`;
  const catHojaBSlug = `cat-hoja-b-${sufijo}`;
  const catInactivaSlug = `cat-inactiva-${sufijo}`;

  let catPadreId = 0;
  let catHojaAId = 0;
  let catHojaBId = 0;
  let catInactivaId = 0;

  let attrColorId = 0;
  let valorRojoId = 0;
  let valorAzulId = 0;

  let productoA: Fixture;
  let productoB: Fixture;
  let productoBorrador: Fixture;
  let productoInactivo: Fixture;
  let productoSinVariantes: Fixture;
  let productoSinAtributo: Fixture;
  let productoCatInactiva: Fixture;

  const urlImagenPrincipal = `https://img.test/${sufijo}/principal.png`;
  const urlImagenSecundaria = `https://img.test/${sufijo}/secundaria.png`;
  const urlImagenInactiva = `https://img.test/${sufijo}/inactiva.png`;
  const urlImagenVariantePrincipal = `https://img.test/${sufijo}/variante-principal.png`;
  const urlImagenVarianteSecundaria = `https://img.test/${sufijo}/variante-secundaria.png`;
  const urlImagenVarianteAzul = `https://img.test/${sufijo}/variante-azul.png`;
  const urlImagenVarianteInactiva = `https://img.test/${sufijo}/variante-inactiva.png`;

  function limpiarConsultas(): void {
    consultas = [];
  }

  function reportarConsultas(etiqueta: string): number {
    console.info(`[sql] ${etiqueta}: ${consultas.length} consulta(s)`);
    for (const consulta of consultas) {
      console.info(`[sql]   ${consulta.duration}ms ${consulta.query} params=${consulta.params}`);
    }
    return consultas.length;
  }

  async function crearProducto(opciones: OpcionesProducto): Promise<Fixture> {
    return prisma.$transaction(async (tx) => {
      const creado = await tx.producto.create({
        data: {
          idCategoria: opciones.idCategoria,
          idAtributoPrincipal: opciones.idAtributoPrincipal ?? null,
          nombre: opciones.nombre,
          slug: opciones.slug,
          descripcionCorta: `Descripción corta de ${opciones.nombre}`,
          descripcion: `Descripción larga de ${opciones.nombre}`,
          destacado: opciones.destacado ?? false,
          estado: EstadoProducto.Borrador,
        },
        select: { idProducto: true },
      });

      // id_lista_principal is assigned by an AFTER INSERT trigger.
      const fila = await tx.producto.findUniqueOrThrow({
        where: { idProducto: creado.idProducto },
        select: { idListaPrincipal: true },
      });
      const idListaPrincipal = fila.idListaPrincipal;
      if (idListaPrincipal === null) {
        throw new Error('El producto de prueba no tiene lista principal.');
      }

      const presentaciones: number[] = [];
      const presentacionesCreadas: {
        idPresentacion: number;
        unidadesReferencia: number;
        salto: number;
        minimo: number;
      }[] = [];
      for (const [indice, presentacion] of (opciones.presentaciones ?? []).entries()) {
        const creada = await tx.presentacion.create({
          data: {
            idProducto: creado.idProducto,
            nombre: presentacion.nombre,
            unidadesReferencia: presentacion.unidadesReferencia,
            salto: presentacion.salto,
            minimo: presentacion.minimo,
            principal: indice === 0,
            orden: indice + 1,
          },
          select: { idPresentacion: true },
        });
        const esPack =
          presentacion.unidadesReferencia > 1 &&
          presentacion.salto % presentacion.unidadesReferencia === 0 &&
          presentacion.minimo % presentacion.unidadesReferencia === 0;
        const precioComercial = new Prisma.Decimal(presentacion.precio);
        await tx.precioPresentacion.create({
          data: {
            idListaPrecio: idListaPrincipal,
            idPresentacion: creada.idPresentacion,
            precioComercial: esPack
              ? precioComercial.times(presentacion.unidadesReferencia)
              : precioComercial,
            precioUnitario: presentacion.precio,
          },
        });
        presentaciones.push(creada.idPresentacion);
        presentacionesCreadas.push({
          idPresentacion: creada.idPresentacion,
          unidadesReferencia: presentacion.unidadesReferencia,
          salto: presentacion.salto,
          minimo: presentacion.minimo,
        });
      }

      const variantes: number[] = [];
      for (const idValor of opciones.valores ?? []) {
        const variante = await tx.productoVariante.create({
          data: {
            idProducto: creado.idProducto,
            idListaPrecio: idListaPrincipal,
            idValor,
            sku: '',
          },
          select: { idVariante: true },
        });
        variantes.push(variante.idVariante);
      }

      // A product without principal attribute gets its single variant from the
      // AFTER INSERT trigger; pick it up so fixtures can attach images to it.
      if (variantes.length === 0) {
        const automaticas = await tx.productoVariante.findMany({
          where: { idProducto: creado.idProducto },
          select: { idVariante: true },
          orderBy: { idVariante: 'asc' },
        });
        variantes.push(...automaticas.map((variante) => variante.idVariante));
      }

      for (const imagen of opciones.imagenesVariante ?? []) {
        await tx.imagenVariante.create({
          data: {
            idVariante: variantes[imagen.indiceVariante],
            publicId: imagen.publicId,
            url: imagen.url,
            principal: imagen.principal ?? false,
            ordenImagen: imagen.orden ?? 1,
            estado: imagen.estado ?? EstadoGenerico.Activo,
          },
        });
      }

      for (const lista of opciones.listasSecundarias ?? []) {
        const creada = await tx.listaPrecio.create({
          data: {
            idProducto: creado.idProducto,
            nombre: lista.nombre,
            orden: lista.orden ?? 1,
          },
          select: { idListaPrecio: true },
        });
        for (const precio of lista.precios) {
          const presentacion = presentacionesCreadas[precio.indicePresentacion];
          const esPack =
            presentacion.unidadesReferencia > 1 &&
            presentacion.salto % presentacion.unidadesReferencia === 0 &&
            presentacion.minimo % presentacion.unidadesReferencia === 0;
          const precioComercial = new Prisma.Decimal(precio.precio);
          await tx.precioPresentacion.create({
            data: {
              idListaPrecio: creada.idListaPrecio,
              idPresentacion: presentaciones[precio.indicePresentacion],
              precioComercial: esPack
                ? precioComercial.times(presentacion.unidadesReferencia)
                : precioComercial,
              precioUnitario: precio.precio,
            },
          });
        }
      }

      for (const imagen of opciones.imagenes ?? []) {
        await tx.imagenProducto.create({
          data: {
            idProducto: creado.idProducto,
            publicId: imagen.publicId,
            url: imagen.url,
            principal: imagen.principal ?? false,
            ordenImagen: imagen.orden ?? 1,
            estado: imagen.estado ?? EstadoGenerico.Activo,
          },
        });
      }

      if (opciones.activar !== false) {
        await tx.producto.update({
          where: { idProducto: creado.idProducto },
          data: { estado: EstadoProducto.Activo },
        });
      }

      if (opciones.stock) {
        for (const [indice, cantidad] of opciones.stock.entries()) {
          await tx.inventario.update({
            where: { idVariante: variantes[indice] },
            data: { stockActual: cantidad },
          });
        }
      }

      return {
        idProducto: creado.idProducto,
        idListaPrincipal,
        slug: opciones.slug,
        nombre: opciones.nombre,
        presentaciones,
        variantes,
      };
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

    // Prisma emits one event per statement (raw queries included), which is
    // exactly what the 1-3 query budget is measured on.
    const registrar = prisma.$on as unknown as (
      event: 'query',
      callback: (evento: Consulta) => void,
    ) => void;
    registrar.call(prisma, 'query', (evento) => consultas.push(evento));

    const padre = await prisma.categoria.create({
      data: {
        nombre: `Catálogo Padre ${sufijo}`,
        slug: catPadreSlug,
        estado: EstadoGenerico.Activo,
      },
      select: { idCategoria: true },
    });
    catPadreId = padre.idCategoria;

    const hojaA = await prisma.categoria.create({
      data: {
        nombre: `Catálogo Hoja A ${sufijo}`,
        slug: catHojaASlug,
        idCategoriaPadre: catPadreId,
        estado: EstadoGenerico.Activo,
      },
      select: { idCategoria: true },
    });
    catHojaAId = hojaA.idCategoria;

    const hojaB = await prisma.categoria.create({
      data: {
        nombre: `Catálogo Hoja B ${sufijo}`,
        slug: catHojaBSlug,
        idCategoriaPadre: catPadreId,
        estado: EstadoGenerico.Activo,
      },
      select: { idCategoria: true },
    });
    catHojaBId = hojaB.idCategoria;

    const inactiva = await prisma.categoria.create({
      data: {
        nombre: `Catálogo Inactiva ${sufijo}`,
        slug: catInactivaSlug,
        estado: EstadoGenerico.Activo,
      },
      select: { idCategoria: true },
    });
    catInactivaId = inactiva.idCategoria;

    const color = await prisma.atributo.create({
      data: {
        nombre: `Color Catálogo ${sufijo}`,
        tipo: 'TEXTO',
        tipoVisualizacion: 'color',
        estado: EstadoGenerico.Activo,
      },
      select: { idAtributo: true },
    });
    attrColorId = color.idAtributo;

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

    productoA = await crearProducto({
      slug: `catalogo-alfa-${sufijo}`,
      nombre: `Catálogo Alfa ${sufijo}`,
      idCategoria: catHojaAId,
      idAtributoPrincipal: attrColorId,
      valores: [valorRojoId, valorAzulId],
      destacado: true,
      presentaciones: [
        { nombre: 'Docena', unidadesReferencia: 12, salto: 12, minimo: 12, precio: '10.0000' },
        { nombre: 'Unidad', unidadesReferencia: 1, salto: 1, minimo: 1, precio: '1.5000' },
      ],
      imagenes: [
        { publicId: `${sufijo}-sec`, url: urlImagenSecundaria, principal: false, orden: 1 },
        { publicId: `${sufijo}-pri`, url: urlImagenPrincipal, principal: true, orden: 2 },
        {
          publicId: `${sufijo}-off`,
          url: urlImagenInactiva,
          principal: false,
          orden: 3,
          estado: EstadoGenerico.Inactivo,
        },
      ],
      imagenesVariante: [
        {
          indiceVariante: 0,
          publicId: `${sufijo}-v0-pri`,
          url: urlImagenVariantePrincipal,
          principal: true,
          orden: 2,
        },
        {
          indiceVariante: 0,
          publicId: `${sufijo}-v0-sec`,
          url: urlImagenVarianteSecundaria,
          principal: false,
          orden: 1,
        },
        {
          indiceVariante: 0,
          publicId: `${sufijo}-v0-off`,
          url: urlImagenVarianteInactiva,
          principal: false,
          orden: 3,
          estado: EstadoGenerico.Inactivo,
        },
        {
          indiceVariante: 1,
          publicId: `${sufijo}-v1-pri`,
          url: urlImagenVarianteAzul,
          principal: true,
          orden: 1,
        },
      ],
      listasSecundarias: [
        {
          nombre: 'Mayorista',
          orden: 1,
          precios: [{ indicePresentacion: 0, precio: '8.0000' }],
        },
      ],
      stock: [7, 3],
    });

    productoB = await crearProducto({
      slug: `catalogo-beta-${sufijo}`,
      nombre: `Catálogo Beta ${sufijo}`,
      idCategoria: catHojaBId,
      idAtributoPrincipal: attrColorId,
      valores: [valorRojoId],
      presentaciones: [
        { nombre: 'Unidad', unidadesReferencia: 1, salto: 1, minimo: 1, precio: '2.0000' },
      ],
      stock: [1],
    });

    productoBorrador = await crearProducto({
      slug: `catalogo-borrador-${sufijo}`,
      nombre: `Catálogo Borrador ${sufijo}`,
      idCategoria: catHojaAId,
      idAtributoPrincipal: attrColorId,
      activar: false,
    });

    productoInactivo = await crearProducto({
      slug: `catalogo-inactivo-${sufijo}`,
      nombre: `Catálogo Inactivo ${sufijo}`,
      idCategoria: catHojaAId,
      idAtributoPrincipal: attrColorId,
      activar: false,
    });
    await prisma.producto.update({
      where: { idProducto: productoInactivo.idProducto },
      data: { estado: EstadoProducto.Inactivo },
    });

    productoSinVariantes = await crearProducto({
      slug: `catalogo-sin-variantes-${sufijo}`,
      nombre: `Catálogo Sin Variantes ${sufijo}`,
      idCategoria: catHojaAId,
      idAtributoPrincipal: attrColorId,
      valores: [valorRojoId],
      presentaciones: [
        { nombre: 'Unidad', unidadesReferencia: 1, salto: 1, minimo: 1, precio: '4.0000' },
      ],
    });
    await prisma.productoVariante.update({
      where: { idVariante: productoSinVariantes.variantes[0] },
      data: { estado: EstadoGenerico.Inactivo },
    });

    productoSinAtributo = await crearProducto({
      slug: `catalogo-sin-atributo-${sufijo}`,
      nombre: 'Catálogo Sin Atributo Principal',
      idCategoria: catHojaBId,
      idAtributoPrincipal: null,
      presentaciones: [
        { nombre: 'Unidad', unidadesReferencia: 1, salto: 1, minimo: 1, precio: '3.0000' },
      ],
    });

    productoCatInactiva = await crearProducto({
      slug: `catalogo-cat-inactiva-${sufijo}`,
      nombre: `Catálogo Categoría Inactiva ${sufijo}`,
      idCategoria: catInactivaId,
      idAtributoPrincipal: attrColorId,
      valores: [valorRojoId],
      presentaciones: [
        { nombre: 'Unidad', unidadesReferencia: 1, salto: 1, minimo: 1, precio: '5.0000' },
      ],
    });
    await prisma.categoria.update({
      where: { idCategoria: catInactivaId },
      data: { estado: EstadoGenerico.Inactivo },
    });

    // The category cascade leaves the product Inactivo; the catalog must hide it.
    const catInactiva = await prisma.producto.findUniqueOrThrow({
      where: { idProducto: productoCatInactiva.idProducto },
      select: { estado: true },
    });
    expect(catInactiva.estado).toBe(EstadoProducto.Inactivo);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('lista sin token, con precio desde, categoría, presentaciones e imágenes activas', async () => {
    limpiarConsultas();
    const res = await http
      .get(`/productos?busqueda=${encodeURIComponent(sufijo)}&limit=50`)
      .expect(200);
    const totalConsultas = reportarConsultas('GET /productos');
    expect(totalConsultas).toBe(2);

    expect(res.body.meta).toEqual({ page: 1, limit: 50, total: 2 });
    expect(slugsDe(res.body)).toEqual([productoA.slug, productoB.slug].sort());

    const itemA = res.body.data.find(
      (producto: { slug: string }) => producto.slug === productoA.slug,
    );
    expect(itemA).toMatchObject({
      idProducto: productoA.idProducto,
      nombre: productoA.nombre,
      slug: productoA.slug,
      descripcionCorta: `Descripción corta de ${productoA.nombre}`,
      destacado: true,
      rating: null,
      categoria: { idCategoria: catHojaAId, slug: catHojaASlug },
      precioUnitarioDesde: '1.5',
      precioComercialDesde: '1.5',
    });
    expect(itemA.presentaciones.map((p: { idPresentacion: number }) => p.idPresentacion)).toEqual(
      productoA.presentaciones,
    );
    expect(itemA.imagenes.map((imagen: { url: string }) => imagen.url)).toEqual([
      urlImagenPrincipal,
      urlImagenSecundaria,
    ]);

    const claves = recolectarClaves(res.body);
    for (const campo of CAMPOS_PROHIBIDOS) {
      expect(claves.has(campo)).toBe(false);
    }
  });

  it('filtra por slug de categoría incluyendo descendientes y oculta inactivas', async () => {
    const porPadre = await http
      .get(`/productos?categoria=${catPadreSlug}&busqueda=${encodeURIComponent(sufijo)}`)
      .expect(200);
    expect(porPadre.body.meta.total).toBe(2);
    expect(slugsDe(porPadre.body)).toEqual([productoA.slug, productoB.slug].sort());

    const porHoja = await http
      .get(`/productos?categoria=${catHojaASlug}&busqueda=${encodeURIComponent(sufijo)}`)
      .expect(200);
    expect(porHoja.body.meta.total).toBe(1);
    expect(slugsDe(porHoja.body)).toEqual([productoA.slug]);

    const inactiva = await http
      .get(`/productos?categoria=${catInactivaSlug}&busqueda=${encodeURIComponent(sufijo)}`)
      .expect(200);
    expect(inactiva.body).toEqual({ data: [], meta: { page: 1, limit: 20, total: 0 } });

    const inexistente = await http.get(`/productos?categoria=no-existe-${sufijo}`).expect(200);
    expect(inexistente.body.meta.total).toBe(0);
  });

  it('pagina con page/limit y valida el máximo de 50', async () => {
    const pagina1 = await http
      .get(`/productos?busqueda=${encodeURIComponent(sufijo)}&limit=1&page=1`)
      .expect(200);
    const pagina2 = await http
      .get(`/productos?busqueda=${encodeURIComponent(sufijo)}&limit=1&page=2`)
      .expect(200);
    const pagina4 = await http
      .get(`/productos?busqueda=${encodeURIComponent(sufijo)}&limit=1&page=4`)
      .expect(200);

    expect(pagina1.body.meta).toEqual({ page: 1, limit: 1, total: 2 });
    expect(pagina2.body.meta).toEqual({ page: 2, limit: 1, total: 2 });
    expect(pagina1.body.data).toHaveLength(1);
    expect(pagina2.body.data).toHaveLength(1);
    expect(pagina1.body.data[0].idProducto).not.toBe(pagina2.body.data[0].idProducto);
    expect(pagina4.body).toEqual({ data: [], meta: { page: 4, limit: 1, total: 2 } });

    await http.get('/productos?limit=50').expect(200);
    await http.get('/productos?limit=51').expect(400);
    await http.get('/productos?limit=1000').expect(400);
    await http.get('/productos?limit=0').expect(400);
    await http.get('/productos?page=0').expect(400);
    await http.get('/productos?limit=abc').expect(400);
    await http.get('/productos?desconocido=1').expect(400);
  });

  it('devuelve el detalle con stock, listas, precios y sin campos internos', async () => {
    limpiarConsultas();
    const res = await http.get(`/productos/${productoA.slug}`).expect(200);
    const totalConsultas = reportarConsultas('GET /productos/:slug');
    expect(totalConsultas).toBe(1);

    const detalle = res.body.data;
    expect(detalle).toMatchObject({
      idProducto: productoA.idProducto,
      slug: productoA.slug,
      descripcion: `Descripción larga de ${productoA.nombre}`,
      precioUnitarioDesde: '1.5',
      precioComercialDesde: '1.5',
    });
    expect(detalle.presentaciones.map((p: { idPresentacion: number }) => p.idPresentacion)).toEqual(
      productoA.presentaciones,
    );
    expect(detalle.imagenes.map((imagen: { url: string }) => imagen.url)).toEqual([
      urlImagenPrincipal,
      urlImagenSecundaria,
    ]);

    type VarianteDetalle = {
      idVariante: number;
      sku: string;
      idListaPrecio: number;
      valor: { idValor: number; valor: string; visualValue: string | null } | null;
      stockActual: number;
      imagenes: { idImagen: number; url: string; principal: boolean; orden: number }[];
    };
    const variantesDetalle = detalle.variantes as VarianteDetalle[];
    expect(variantesDetalle).toHaveLength(2);

    const varianteRoja = variantesDetalle.find(
      (variante) => variante.idVariante === productoA.variantes[0],
    );
    const varianteAzul = variantesDetalle.find(
      (variante) => variante.idVariante === productoA.variantes[1],
    );

    expect(varianteRoja).toMatchObject({
      idVariante: productoA.variantes[0],
      idListaPrecio: productoA.idListaPrincipal,
      valor: { idValor: valorRojoId, valor: `Rojo ${sufijo}`, visualValue: '#FF0000' },
      stockActual: 7,
    });
    expect(varianteRoja?.sku).toMatch(/^P\d{5}-\d{3}$/);
    expect(varianteRoja?.imagenes.map((imagen) => imagen.url)).toEqual([
      urlImagenVariantePrincipal,
      urlImagenVarianteSecundaria,
    ]);

    expect(varianteAzul).toMatchObject({
      idVariante: productoA.variantes[1],
      idListaPrecio: productoA.idListaPrincipal,
      valor: { idValor: valorAzulId, valor: `Azul ${sufijo}`, visualValue: '#0000FF' },
      stockActual: 3,
    });
    expect(varianteAzul?.imagenes.map((imagen) => imagen.url)).toEqual([urlImagenVarianteAzul]);

    const urlsVariantes = variantesDetalle.flatMap((variante) =>
      variante.imagenes.map((imagen) => imagen.url),
    );
    expect(urlsVariantes).not.toContain(urlImagenVarianteInactiva);

    for (const variante of variantesDetalle) {
      expect(Object.keys(variante).sort()).toEqual(
        ['idVariante', 'sku', 'idListaPrecio', 'valor', 'stockActual', 'imagenes'].sort(),
      );

      // Every variant points to an active list of the same product.
      expect(
        detalle.listasPrecio.map((lista: { idListaPrecio: number }) => lista.idListaPrecio),
      ).toContain(variante.idListaPrecio);
      const lista = await prisma.listaPrecio.findUniqueOrThrow({
        where: { idListaPrecio: variante.idListaPrecio },
        select: { idProducto: true, estado: true },
      });
      expect(lista).toEqual({ idProducto: productoA.idProducto, estado: EstadoGenerico.Activo });
    }

    expect(detalle.listasPrecio.map((lista: { nombre: string }) => lista.nombre)).toEqual([
      'Principal',
      'Mayorista',
    ]);

    const principal = detalle.listasPrecio[0];
    expect(principal.idListaPrecio).toBe(productoA.idListaPrincipal);
    expect(principal.esPrincipal).toBe(true);
    expect(principal.precios).toHaveLength(2);
    for (const precio of principal.precios) {
      expect(precio.disponible).toBe(true);
      expect(typeof precio.precioUnitario).toBe('string');
      expect(typeof precio.precioReferencia).toBe('string');
      const presentacion = detalle.presentaciones.find(
        (p: { idPresentacion: number }) => p.idPresentacion === precio.idPresentacion,
      );
      expect(Number(precio.precioReferencia)).toBeCloseTo(
        presentacion.unidadesReferencia * Number(precio.precioUnitario),
        4,
      );
    }

    const claves = recolectarClaves(res.body);
    for (const campo of CAMPOS_PROHIBIDOS) {
      expect(claves.has(campo)).toBe(false);
    }
  });

  it('devuelve valor null y sin imágenes para un producto sin atributo principal', async () => {
    const res = await http.get(`/productos/${productoSinAtributo.slug}`).expect(200);
    const detalle = res.body.data;

    expect(detalle.variantes).toHaveLength(1);
    const [variante] = detalle.variantes;
    expect(variante).toMatchObject({
      idVariante: productoSinAtributo.variantes[0],
      idListaPrecio: productoSinAtributo.idListaPrincipal,
      valor: null,
      stockActual: 0,
      imagenes: [],
    });
    expect(variante.sku).toMatch(/^P\d{5}-\d{3}$/);
    expect(detalle.listasPrecio).toHaveLength(1);
    expect(detalle.listasPrecio[0]).toMatchObject({
      idListaPrecio: productoSinAtributo.idListaPrincipal,
      esPrincipal: true,
    });

    const lista = await prisma.listaPrecio.findUniqueOrThrow({
      where: { idListaPrecio: variante.idListaPrecio },
      select: { idProducto: true, estado: true },
    });
    expect(lista).toEqual({
      idProducto: productoSinAtributo.idProducto,
      estado: EstadoGenerico.Activo,
    });
  });

  it('oculta las variantes inactivas en el detalle', async () => {
    await prisma.productoVariante.update({
      where: { idVariante: productoA.variantes[1] },
      data: { estado: EstadoGenerico.Inactivo },
    });

    const res = await http.get(`/productos/${productoA.slug}`).expect(200);
    expect(res.body.data.variantes.map((v: { idVariante: number }) => v.idVariante)).toEqual([
      productoA.variantes[0],
    ]);
  });

  it('marca disponible=false cuando la lista no tiene precio para la presentación', async () => {
    const res = await http.get(`/productos/${productoA.slug}`).expect(200);
    const mayorista = res.body.data.listasPrecio.find(
      (lista: { nombre: string }) => lista.nombre === 'Mayorista',
    );

    expect(mayorista.precios).toHaveLength(2);
    expect(mayorista.esPrincipal).toBe(false);
    expect(
      mayorista.precios.find(
        (precio: { idPresentacion: number }) =>
          precio.idPresentacion === productoA.presentaciones[0],
      ),
    ).toMatchObject({ disponible: true, precioUnitario: '8', precioReferencia: '96' });
    expect(
      mayorista.precios.find(
        (precio: { idPresentacion: number }) =>
          precio.idPresentacion === productoA.presentaciones[1],
      ),
    ).toEqual({
      idPresentacion: productoA.presentaciones[1],
      disponible: false,
      precioUnitario: null,
      precioReferencia: null,
    });
  });

  it('devuelve 404 para productos Borrador o Inactivo', async () => {
    await http.get(`/productos/${productoBorrador.slug}`).expect(404);
    await http.get(`/productos/${productoInactivo.slug}`).expect(404);

    const borrador = await http
      .get(`/productos?busqueda=${encodeURIComponent(productoBorrador.nombre)}`)
      .expect(200);
    expect(borrador.body.meta.total).toBe(0);

    const inactivo = await http
      .get(`/productos?busqueda=${encodeURIComponent(productoInactivo.nombre)}`)
      .expect(200);
    expect(inactivo.body.meta.total).toBe(0);
  });

  it('oculta los productos de una categoría inactiva', async () => {
    await http.get(`/productos/${productoCatInactiva.slug}`).expect(404);

    const listado = await http
      .get(`/productos?busqueda=${encodeURIComponent(productoCatInactiva.nombre)}`)
      .expect(200);
    expect(listado.body.meta.total).toBe(0);
  });

  it('oculta un producto activo que se quedó sin variantes activas', async () => {
    const fila = await prisma.producto.findUniqueOrThrow({
      where: { idProducto: productoSinVariantes.idProducto },
      select: { estado: true },
    });
    expect(fila.estado).toBe(EstadoProducto.Activo);

    await http.get(`/productos/${productoSinVariantes.slug}`).expect(404);

    const listado = await http
      .get(`/productos?busqueda=${encodeURIComponent(productoSinVariantes.nombre)}`)
      .expect(200);
    expect(listado.body.meta.total).toBe(0);
  });
});
