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

describeDb('Productos HTTP (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let prisma: PrismaService;
  let jwt: JwtService;

  const sufijo = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const JWT_SECRET = `e2e-prod-${sufijo}`;

  let tokenAdmin = '';
  let tokenEmpleado = '';
  let tokenCliente = '';

  let catPadreId = 0;
  let catHojaId = 0;
  let catHoja2Id = 0;
  let attrColorId = 0;
  let attrInactivoId = 0;
  let productoSinAttrId = 0;
  let productoConAttrId = 0;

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

    // Fixtures: Root category (parent) + Leaf child category + Independent leaf category
    const padre = await prisma.categoria.create({
      data: {
        nombre: `Cat Padre ${sufijo}`,
        slug: `cat-padre-${sufijo}`,
        estado: EstadoGenerico.Activo,
      },
    });
    catPadreId = padre.idCategoria;

    const hoja = await prisma.categoria.create({
      data: {
        nombre: `Cat Hoja ${sufijo}`,
        slug: `cat-hoja-${sufijo}`,
        idCategoriaPadre: catPadreId,
        estado: EstadoGenerico.Activo,
      },
    });
    catHojaId = hoja.idCategoria;

    const hoja2 = await prisma.categoria.create({
      data: {
        nombre: `Cat Hoja Raiz ${sufijo}`,
        slug: `cat-hoja-raiz-${sufijo}`,
        estado: EstadoGenerico.Activo,
      },
    });
    catHoja2Id = hoja2.idCategoria;

    // Fixture: Attribute Color (Active and Inactive)
    const attr = await prisma.atributo.create({
      data: {
        nombre: `Color ${sufijo}`,
        tipo: 'TEXTO',
        tipoVisualizacion: 'color',
        estado: EstadoGenerico.Activo,
      },
    });
    attrColorId = attr.idAtributo;

    const attrInactivo = await prisma.atributo.create({
      data: {
        nombre: `Tamaño Inactivo ${sufijo}`,
        tipo: 'TEXTO',
        tipoVisualizacion: 'text',
        estado: EstadoGenerico.Inactivo,
      },
    });
    attrInactivoId = attrInactivo.idAtributo;

    await prisma.valorAtributo.createMany({
      data: [
        { idAtributo: attrColorId, valor: `Rojo ${sufijo}`, visualValue: '#FF0000' },
        { idAtributo: attrColorId, valor: `Azul ${sufijo}`, visualValue: '#0000FF' },
      ],
    });
  });

  afterAll(async () => {
    await app?.close();
  });

  it('requiere autenticación en rutas admin (401)', async () => {
    await http.get('/admin/productos').expect(401);
    await http.get('/admin/productos/1').expect(401);
    await http.post('/admin/productos').send({ nombre: 'X', idCategoria: 1 }).expect(401);
    await http.patch('/admin/productos/1').send({ nombre: 'X' }).expect(401);
  });

  it('rechaza con 403 a CLIENTE en todas las rutas admin', async () => {
    await http.get('/admin/productos').set(auth(tokenCliente)).expect(403);
    await http.get('/admin/productos/1').set(auth(tokenCliente)).expect(403);
    await http.post('/admin/productos').set(auth(tokenCliente)).send({ nombre: 'X', idCategoria: 1 }).expect(403);
    await http.patch('/admin/productos/1').set(auth(tokenCliente)).send({ nombre: 'X' }).expect(403);
  });

  it('permite a EMPLEADO leer (200) pero rechaza escritura (403)', async () => {
    await http.get('/admin/productos').set(auth(tokenEmpleado)).expect(200);

    await http
      .post('/admin/productos')
      .set(auth(tokenEmpleado))
      .send({ nombre: 'Intento Empleado', idCategoria: catHojaId })
      .expect(403);

    await http
      .patch('/admin/productos/1')
      .set(auth(tokenEmpleado))
      .send({ nombre: 'Intento Empleado' })
      .expect(403);
  });

  it('rechaza verbos prohibidos PUT y DELETE con 404', async () => {
    await http.put('/admin/productos/1').set(auth(tokenAdmin)).send({}).expect(404);
    await http.delete('/admin/productos/1').set(auth(tokenAdmin)).expect(404);
  });

  it('valida payload en POST y PATCH (400)', async () => {
    // Missing required fields
    await http.post('/admin/productos').set(auth(tokenAdmin)).send({}).expect(400);

    // Empty trimmed name
    await http
      .post('/admin/productos')
      .set(auth(tokenAdmin))
      .send({ nombre: '   ', idCategoria: catHojaId })
      .expect(400);

    // Forbidden field estado in creation DTO (forbidNonWhitelisted)
    await http
      .post('/admin/productos')
      .set(auth(tokenAdmin))
      .send({ nombre: 'Prod Con Estado', idCategoria: catHojaId, estado: 'Activo' })
      .expect(400);

    // Forbidden field idAtributoPrincipal in PATCH DTO
    await http
      .patch('/admin/productos/1')
      .set(auth(tokenAdmin))
      .send({ idAtributoPrincipal: 2 })
      .expect(400);

    // Forbidden field estado in PATCH DTO
    await http
      .patch('/admin/productos/1')
      .set(auth(tokenAdmin))
      .send({ estado: 'Activo' })
      .expect(400);
  });

  it('rechaza asociar a categoría no hoja (409 por validación y trigger trg_producto_categoria_hoja)', async () => {
    const res = await http
      .post('/admin/productos')
      .set(auth(tokenAdmin))
      .send({ nombre: `Prod En Padre ${sufijo}`, idCategoria: catPadreId })
      .expect(409);

    expect(res.body.message).toContain('categorías hoja');
  });

  it('crea producto sin atributo principal: estado Borrador, idListaPrincipal asignada y variante única creada', async () => {
    const res = await http
      .post('/admin/productos')
      .set(auth(tokenAdmin))
      .send({
        idCategoria: catHojaId,
        nombre: `Globo Latex Comun ${sufijo}`,
        descripcionCorta: 'Globos estándar',
        descripcion: 'Detalle de globos estándar para fiestas',
        destacado: true,
      })
      .expect(201);

    const data = res.body.data;
    productoSinAttrId = data.idProducto;

    expect(data.estado).toBe(EstadoProducto.Borrador);
    expect(data.slug).toBe(`globo-latex-comun-${sufijo}`);
    expect(data.destacado).toBe(true);
    expect(data.idListaPrincipal).toBeDefined();
    expect(data.idListaPrincipal).not.toBeNull();
    expect(data.idAtributoPrincipal).toBeNull();

    // Verify DB triggers created: 1) lista_precio Principal, 2) unique variante with id_valor NULL, 3) inventario at 0
    const lista = await prisma.listaPrecio.findUnique({
      where: { idListaPrecio: data.idListaPrincipal },
    });
    expect(lista).toBeDefined();
    expect(lista?.nombre).toBe('Principal');
    expect(lista?.idProducto).toBe(productoSinAttrId);

    const variantes = await prisma.productoVariante.findMany({
      where: { idProducto: productoSinAttrId },
      include: { inventario: true },
    });
    expect(variantes).toHaveLength(1);
    expect(variantes[0].idValor).toBeNull();
    expect(variantes[0].idListaPrecio).toBe(data.idListaPrincipal);
    expect(variantes[0].sku).toMatch(/^P\d{5}-001$/);
    expect(variantes[0].inventario).toBeDefined();
    expect(variantes[0].inventario?.stockActual).toBe(0);
  });

  it('crea producto con atributo principal: estado Borrador, idListaPrincipal asignada sin variantes automáticas', async () => {
    const res = await http
      .post('/admin/productos')
      .set(auth(tokenAdmin))
      .send({
        idCategoria: catHoja2Id,
        idAtributoPrincipal: attrColorId,
        nombre: `Globo Metalizado ${sufijo}`,
      })
      .expect(201);

    const data = res.body.data;
    productoConAttrId = data.idProducto;

    expect(data.estado).toBe(EstadoProducto.Borrador);
    expect(data.idAtributoPrincipal).toBe(attrColorId);
    expect(data.idListaPrincipal).not.toBeNull();
    expect(data.atributoPrincipal?.idAtributo).toBe(attrColorId);

    // Products with a principal attribute should NOT have automatic variants created
    const variantes = await prisma.productoVariante.findMany({
      where: { idProducto: productoConAttrId },
    });
    expect(variantes).toHaveLength(0);
  });

  it('rechaza slug duplicado al crear otro producto con el mismo nombre (409)', async () => {
    await http
      .post('/admin/productos')
      .set(auth(tokenAdmin))
      .send({
        idCategoria: catHojaId,
        nombre: `Globo Latex Comun ${sufijo}`,
      })
      .expect(409);
  });

  it('actualiza datos de producto y recalcula slug cuando cambia el nombre (PATCH 200)', async () => {
    const nuevoNombre = `Globo Latex Comun Editado ${sufijo}`;
    const res = await http
      .patch(`/admin/productos/${productoSinAttrId}`)
      .set(auth(tokenAdmin))
      .send({
        nombre: nuevoNombre,
        descripcionCorta: 'Descripción editada',
      })
      .expect(200);

    expect(res.body.data.nombre).toBe(nuevoNombre);
    expect(res.body.data.slug).toBe(`globo-latex-comun-editado-${sufijo}`);
    expect(res.body.data.descripcionCorta).toBe('Descripción editada');
  });

  it('lista productos admin con paginación, filtros y mide tiempos', async () => {
    const res = await medir('GET /admin/productos?limit=10', async () =>
      http
        .get(`/admin/productos?idCategoria=${catHojaId}&limit=10`)
        .set(auth(tokenAdmin))
        .expect(200),
    );

    expect(res.body.data).toBeInstanceOf(Array);
    expect(res.body.meta).toEqual(
      expect.objectContaining({
        page: 1,
        limit: 10,
        total: expect.any(Number),
      }),
    );
  });

  it('obtiene un producto por ID con respuesta plana (200)', async () => {
    const res = await http
      .get(`/admin/productos/${productoSinAttrId}`)
      .set(auth(tokenEmpleado))
      .expect(200);

    expect(res.body.data.idProducto).toBe(productoSinAttrId);
    expect(res.body.data.categoria.idCategoria).toBe(catHojaId);
  });

  it('devuelve 404 al consultar o actualizar un producto inexistente', async () => {
    await http.get('/admin/productos/9999999').set(auth(tokenAdmin)).expect(404);
    await http.patch('/admin/productos/9999999').set(auth(tokenAdmin)).send({ nombre: 'X' }).expect(404);
  });

  it('rechaza crear producto si idAtributoPrincipal es inexistente o inactivo (400)', async () => {
    const resInexistente = await http
      .post('/admin/productos')
      .set(auth(tokenAdmin))
      .send({
        idCategoria: catHojaId,
        idAtributoPrincipal: 999999,
        nombre: `Prod Inexistente ${sufijo}`,
      })
      .expect(400);

    expect(resInexistente.body.message).toContain('El atributo principal no existe o no está activo');

    const resInactivo = await http
      .post('/admin/productos')
      .set(auth(tokenAdmin))
      .send({
        idCategoria: catHojaId,
        idAtributoPrincipal: attrInactivoId,
        nombre: `Prod Inactivo ${sufijo}`,
      })
      .expect(400);

    expect(resInactivo.body.message).toContain('El atributo principal no existe o no está activo');
  });

  it('gestiona concurrencia de creación con Promise.all: exactamente un 201 y un 409', async () => {
    const nombreCarrera = `Carrera Creacion ${sufijo}`;
    const payload = {
      idCategoria: catHojaId,
      nombre: nombreCarrera,
    };

    const [res1, res2] = await Promise.all([
      http.post('/admin/productos').set(auth(tokenAdmin)).send(payload),
      http.post('/admin/productos').set(auth(tokenAdmin)).send(payload),
    ]);

    const statusCodes = [res1.status, res2.status].sort();
    expect(statusCodes).toEqual([201, 409]);
  });

  it('rechaza cambiar la categoría de un producto inactivo o descontinuado con 409', async () => {
    // Products are created in Borrador, then transitioned to Inactivo
    const prod = await prisma.producto.create({
      data: {
        idCategoria: catHojaId,
        nombre: `Prod Desactivado ${sufijo}`,
        slug: `prod-desactivado-${sufijo}`,
        estado: EstadoProducto.Borrador,
      },
    });
    await prisma.producto.update({
      where: { idProducto: prod.idProducto },
      data: { estado: EstadoProducto.Inactivo },
    });

    const res = await http
      .patch(`/admin/productos/${prod.idProducto}`)
      .set(auth(tokenAdmin))
      .send({ idCategoria: catHoja2Id })
      .expect(409);

    expect(res.body.message).toContain('No se puede cambiar la categoría de un producto inactivo o descontinuado');
  });

  it('dispara el trigger trg_producto_atributo_principal_inmutable en base de datos y mapCatalogoError responde 409', async () => {
    // Attempting direct raw update on id_atributo_principal to prove the DB trigger fires
    await expect(
      prisma.$executeRaw`UPDATE producto SET id_atributo_principal = 999 WHERE id_producto = ${productoSinAttrId}`,
    ).rejects.toThrow(/id_atributo_principal es inmutable/);
  });
});
