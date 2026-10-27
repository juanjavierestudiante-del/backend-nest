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

type ProductoApi = { idProducto: number; idListaPrincipal: number; estado: EstadoProducto };

describeDb('Productos - ciclo de estado HTTP (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let prisma: PrismaService;
  let jwt: JwtService;

  const sufijo = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const JWT_SECRET = `e2e-prod-estado-${sufijo}`;

  let tokenAdmin = '';
  let tokenEmpleado = '';
  let tokenCliente = '';
  let adminId = 0;

  let catHojaId = 0;
  let catInactivaId = 0;
  let attrColorId = 0;
  let attrMaterialId = 0;
  let valorRojoId = 0;

  let productoBaseId = 0;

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

  async function crearProductoApi(
    nombre: string,
    idAtributoPrincipal: number | null,
    idCategoria = catHojaId,
  ): Promise<ProductoApi> {
    const res = await http
      .post('/admin/productos')
      .set(auth(tokenAdmin))
      .send({
        idCategoria,
        ...(idAtributoPrincipal !== null ? { idAtributoPrincipal } : {}),
        nombre: `${nombre} ${sufijo}`,
      })
      .expect(201);
    return res.body.data as ProductoApi;
  }

  async function crearPresentacionApi(
    idProducto: number,
    nombre: string,
    precioPrincipal: string,
  ): Promise<number> {
    const res = await http
      .post(`/admin/productos/${idProducto}/presentaciones`)
      .set(auth(tokenAdmin))
      .send({
        nombre,
        unidadesReferencia: 1,
        salto: 1,
        minimo: 1,
        principal: true,
        precioPrincipal,
      })
      .expect(201);
    return res.body.data.idPresentacion as number;
  }

  async function crearVarianteApi(idProducto: number, idValor: number): Promise<number> {
    const res = await http
      .post(`/admin/productos/${idProducto}/variantes`)
      .set(auth(tokenAdmin))
      .send({ idValor })
      .expect(201);
    return res.body.data.idVariante as number;
  }

  async function crearAtributoSecundarioApi(idProducto: number, idAtributo: number): Promise<void> {
    await http
      .post(`/admin/productos/${idProducto}/atributos`)
      .set(auth(tokenAdmin))
      .send({ idAtributo, valorTexto: 'Algodón' })
      .expect(201);
  }

  async function prepararActivable(
    nombre: string,
    idCategoria = catHojaId,
  ): Promise<{ producto: ProductoApi; idPresentacion: number; idVariante: number }> {
    const producto = await crearProductoApi(nombre, attrColorId, idCategoria);
    const idPresentacion = await crearPresentacionApi(
      producto.idProducto,
      'Unidad',
      '10.0000',
    );
    const idVariante = await crearVarianteApi(producto.idProducto, valorRojoId);
    return { producto, idPresentacion, idVariante };
  }

  function cambiarEstado(idProducto: number, body: Record<string, unknown>) {
    return http
      .patch(`/admin/productos/${idProducto}/estado`)
      .set(auth(tokenAdmin))
      .send(body);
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
    adminId = admin.id_usuario;
    const empleado = await crearUsuario('Empleado', RolUsuario.EMPLEADO);
    const cliente = await crearUsuario('Cliente', RolUsuario.CLIENTE);

    tokenAdmin = jwt.sign({ sub: admin.id_usuario, email: admin.email, role: admin.rol });
    tokenEmpleado = jwt.sign({
      sub: empleado.id_usuario,
      email: empleado.email,
      role: empleado.rol,
    });
    tokenCliente = jwt.sign({ sub: cliente.id_usuario, email: cliente.email, role: cliente.rol });

    const hoja = await prisma.categoria.create({
      data: {
        nombre: `Cat Hoja Estado ${sufijo}`,
        slug: `cat-hoja-estado-${sufijo}`,
        estado: EstadoGenerico.Activo,
      },
      select: { idCategoria: true },
    });
    catHojaId = hoja.idCategoria;

    const inactiva = await prisma.categoria.create({
      data: {
        nombre: `Cat Inactiva Estado ${sufijo}`,
        slug: `cat-inactiva-estado-${sufijo}`,
        estado: EstadoGenerico.Activo,
      },
      select: { idCategoria: true },
    });
    catInactivaId = inactiva.idCategoria;

    const color = await prisma.atributo.create({
      data: {
        nombre: `Color Estado ${sufijo}`,
        tipo: 'TEXTO',
        tipoVisualizacion: 'color',
        estado: EstadoGenerico.Activo,
      },
      select: { idAtributo: true },
    });
    attrColorId = color.idAtributo;

    const material = await prisma.atributo.create({
      data: {
        nombre: `Material Estado ${sufijo}`,
        tipo: 'TEXTO',
        tipoVisualizacion: 'text',
        estado: EstadoGenerico.Activo,
      },
      select: { idAtributo: true },
    });
    attrMaterialId = material.idAtributo;

    const rojo = await prisma.valorAtributo.create({
      data: { idAtributo: attrColorId, valor: `Rojo ${sufijo}`, visualValue: '#FF0000' },
      select: { idValor: true },
    });
    valorRojoId = rojo.idValor;

    productoBaseId = (await crearProductoApi('Producto Estado Base', attrColorId)).idProducto;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('requiere autenticación (401)', async () => {
    await http
      .patch(`/admin/productos/${productoBaseId}/estado`)
      .send({ estado: 'Activo' })
      .expect(401);
  });

  it('rechaza CLIENTE y EMPLEADO en la escritura (403)', async () => {
    const url = `/admin/productos/${productoBaseId}/estado`;
    await http
      .patch(url)
      .set(auth(tokenCliente))
      .send({ estado: 'Inactivo' })
      .expect(403);
    await http
      .patch(url)
      .set(auth(tokenEmpleado))
      .send({ estado: 'Inactivo' })
      .expect(403);
  });

  it('devuelve 404 para un producto inexistente', async () => {
    await http
      .patch('/admin/productos/9999999/estado')
      .set(auth(tokenAdmin))
      .send({ estado: 'Borrador' })
      .expect(404);
  });

  it('valida el payload (400)', async () => {
    const url = `/admin/productos/${productoBaseId}/estado`;
    await http.patch(url).set(auth(tokenAdmin)).send({}).expect(400);
    await http
      .patch(url)
      .set(auth(tokenAdmin))
      .send({ estado: 'NoExiste' })
      .expect(400);
    await http
      .patch(url)
      .set(auth(tokenAdmin))
      .send({ estado: 'Activo', motivo: 'no aplica' })
      .expect(400);
    await http
      .patch(url)
      .set(auth(tokenAdmin))
      .send({ estado: 'Activo', motivo: 'x'.repeat(256) })
      .expect(400);
    await http
      .patch(url)
      .set(auth(tokenAdmin))
      .send({ estado: 'Activo', campoExtra: true })
      .expect(400);
  });

  it('rechaza PUT y DELETE con 404', async () => {
    const url = `/admin/productos/${productoBaseId}/estado`;
    await http.put(url).set(auth(tokenAdmin)).send({}).expect(404);
    await http.delete(url).set(auth(tokenAdmin)).expect(404);
  });

  it('prevalida variante, presentación, lista principal y categoría (409)', async () => {
    const vacio = await crearProductoApi('Producto Estado Vacio', attrColorId);
    const sinVariante = await prepararActivable('Producto Estado Sin Variante');
    await prisma.productoVariante.update({
      where: { idVariante: sinVariante.idVariante },
      data: { estado: EstadoGenerico.Inactivo },
    });

    const sinPresentacion = await crearProductoApi(
      'Producto Estado Sin Presentacion',
      attrColorId,
    );
    await crearVarianteApi(sinPresentacion.idProducto, valorRojoId);

    const sinLista = await prepararActivable('Producto Estado Sin Lista');
    await cambiarEstado(sinLista.producto.idProducto, { estado: 'Activo' }).expect(200);
    await cambiarEstado(sinLista.producto.idProducto, { estado: 'Inactivo' }).expect(200);
    await cambiarEstado(sinLista.producto.idProducto, { estado: 'Borrador' }).expect(200);

    const sinCategoria = await prepararActivable(
      'Producto Estado Sin Categoria',
      catInactivaId,
    );
    await prisma.categoria.update({
      where: { idCategoria: catInactivaId },
      data: { estado: EstadoGenerico.Inactivo },
    });
    await cambiarEstado(sinCategoria.producto.idProducto, { estado: 'Borrador' }).expect(200);

    const variante = await cambiarEstado(vacio.idProducto, { estado: 'Activo' }).expect(409);
    expect(variante.body.message).toContain('al menos una variante activa');

    const presentacion = await cambiarEstado(sinPresentacion.idProducto, {
      estado: 'Activo',
    }).expect(409);
    expect(presentacion.body.message).toContain('presentación activa con precio activo');

    const lista = await cambiarEstado(sinLista.producto.idProducto, {
      estado: 'Activo',
    }).expect(409);
    expect(lista.body.message).toContain('lista de precio principal debe estar activa');

    const categoria = await cambiarEstado(sinCategoria.producto.idProducto, {
      estado: 'Activo',
    }).expect(409);
    expect(categoria.body.message).toContain('categoría inactiva');

    const varianteInactiva = await cambiarEstado(sinVariante.producto.idProducto, {
      estado: 'Activo',
    }).expect(409);
    expect(varianteInactiva.body.message).toContain('al menos una variante activa');
  });

  it('recorre Activo -> Inactivo -> Borrador -> hijos -> Activo', async () => {
    const { producto, idPresentacion, idVariante } = await prepararActivable(
      'Producto Estado Ciclo',
    );
    const idProducto = producto.idProducto;
    await crearAtributoSecundarioApi(idProducto, attrMaterialId);

    const activado = await medir('activación de producto', () =>
      cambiarEstado(idProducto, { estado: 'Activo' }).expect(200),
    );
    expect(activado.body.data.estado).toBe(EstadoProducto.Activo);
    expect(activado.body.data.fechaPublicacion).toBeTruthy();
    expect(activado.body.data.motivoDesactivacion).toBeNull();
    const primeraPublicacion = activado.body.data.fechaPublicacion as string;

    const inactivo = await cambiarEstado(idProducto, {
      estado: 'Inactivo',
      motivo: 'Fin de temporada',
    }).expect(200);
    expect(inactivo.body.data.estado).toBe(EstadoProducto.Inactivo);
    expect(inactivo.body.data.motivoDesactivacion).toBe('Fin de temporada');
    expect(inactivo.body.data.idUsuarioDesactivo).toBe(adminId);
    expect(inactivo.body.data.fechaDesactivacion).toBeTruthy();

    const [lista, presentacion, precio, variante, atributo] = await Promise.all([
      prisma.listaPrecio.findUniqueOrThrow({
        where: { idListaPrecio: producto.idListaPrincipal },
        select: { estado: true },
      }),
      prisma.presentacion.findUniqueOrThrow({
        where: { idPresentacion },
        select: { estado: true },
      }),
      prisma.precioPresentacion.findUniqueOrThrow({
        where: {
          idListaPrecio_idPresentacion: {
            idListaPrecio: producto.idListaPrincipal,
            idPresentacion,
          },
        },
        select: { estado: true },
      }),
      prisma.productoVariante.findUniqueOrThrow({
        where: { idVariante },
        select: { estado: true },
      }),
      prisma.productoAtributo.findFirstOrThrow({
        where: { idProducto },
        select: { estado: true },
      }),
    ]);
    expect(lista.estado).toBe(EstadoGenerico.Inactivo);
    expect(presentacion.estado).toBe(EstadoGenerico.Inactivo);
    expect(precio.estado).toBe(EstadoGenerico.Inactivo);
    expect(variante.estado).toBe(EstadoGenerico.Inactivo);
    expect(atributo.estado).toBe(EstadoGenerico.Inactivo);

    const activarDesdeInactivo = await cambiarEstado(idProducto, {
      estado: 'Activo',
    }).expect(409);
    expect(activarDesdeInactivo.body.message).toContain(
      'Desde Inactivo o Descontinuado solo se puede pasar a Borrador',
    );

    const borrador = await cambiarEstado(idProducto, { estado: 'Borrador' }).expect(200);
    expect(borrador.body.data.estado).toBe(EstadoProducto.Borrador);

    await http
      .patch(`/admin/productos/${idProducto}/listas-precio/${producto.idListaPrincipal}/estado`)
      .set(auth(tokenAdmin))
      .send({ estado: 'Activo' })
      .expect(200);

    await http
      .patch(`/admin/productos/${idProducto}/presentaciones/${idPresentacion}/estado`)
      .set(auth(tokenAdmin))
      .send({ estado: 'Activo' })
      .expect(200);

    await http
      .patch(`/admin/productos/${idProducto}/variantes/${idVariante}/estado`)
      .set(auth(tokenAdmin))
      .send({ estado: 'Activo' })
      .expect(200);

    await http
      .patch(`/admin/productos/${idProducto}/atributos/${attrMaterialId}/estado`)
      .set(auth(tokenAdmin))
      .send({ estado: 'Activo' })
      .expect(200);

    const reactivado = await cambiarEstado(idProducto, { estado: 'Activo' }).expect(200);
    expect(reactivado.body.data.estado).toBe(EstadoProducto.Activo);
    expect(reactivado.body.data.fechaPublicacion).toBe(primeraPublicacion);
    expect(reactivado.body.data.motivoDesactivacion).toBeNull();
    expect(reactivado.body.data.idUsuarioDesactivo).toBeNull();
    expect(reactivado.body.data.fechaDesactivacion).toBeNull();

    const [listaFinal, presentacionFinal, precioFinal, varianteFinal, atributoFinal] =
      await Promise.all([
        prisma.listaPrecio.findUniqueOrThrow({
          where: { idListaPrecio: producto.idListaPrincipal },
          select: { estado: true },
        }),
        prisma.presentacion.findUniqueOrThrow({
          where: { idPresentacion },
          select: { estado: true },
        }),
        prisma.precioPresentacion.findUniqueOrThrow({
          where: {
            idListaPrecio_idPresentacion: {
              idListaPrecio: producto.idListaPrincipal,
              idPresentacion,
            },
          },
          select: { estado: true },
        }),
        prisma.productoVariante.findUniqueOrThrow({
          where: { idVariante },
          select: { estado: true },
        }),
        prisma.productoAtributo.findFirstOrThrow({
          where: { idProducto },
          select: { estado: true },
        }),
      ]);
    expect(listaFinal.estado).toBe(EstadoGenerico.Activo);
    expect(presentacionFinal.estado).toBe(EstadoGenerico.Activo);
    expect(precioFinal.estado).toBe(EstadoGenerico.Activo);
    expect(varianteFinal.estado).toBe(EstadoGenerico.Activo);
    expect(atributoFinal.estado).toBe(EstadoGenerico.Activo);
  });

  it('desde Descontinuado solo permite Borrador, guarda el motivo y cascada los hijos', async () => {
    const { producto, idPresentacion, idVariante } = await prepararActivable(
      'Producto Estado Descontinuado',
    );
    const idProducto = producto.idProducto;

    const descontinuado = await cambiarEstado(idProducto, {
      estado: 'Descontinuado',
      motivo: 'Obsoleto',
    }).expect(200);
    expect(descontinuado.body.data.estado).toBe(EstadoProducto.Descontinuado);
    expect(descontinuado.body.data.motivoDesactivacion).toBe('Obsoleto');
    expect(descontinuado.body.data.idUsuarioDesactivo).toBe(adminId);
    expect(descontinuado.body.data.fechaDesactivacion).toBeTruthy();

    const [lista, presentacion, precio, variante] = await Promise.all([
      prisma.listaPrecio.findUniqueOrThrow({
        where: { idListaPrecio: producto.idListaPrincipal },
        select: { estado: true },
      }),
      prisma.presentacion.findUniqueOrThrow({
        where: { idPresentacion },
        select: { estado: true },
      }),
      prisma.precioPresentacion.findUniqueOrThrow({
        where: {
          idListaPrecio_idPresentacion: {
            idListaPrecio: producto.idListaPrincipal,
            idPresentacion,
          },
        },
        select: { estado: true },
      }),
      prisma.productoVariante.findUniqueOrThrow({
        where: { idVariante },
        select: { estado: true },
      }),
    ]);
    expect(lista.estado).toBe(EstadoGenerico.Inactivo);
    expect(presentacion.estado).toBe(EstadoGenerico.Inactivo);
    expect(precio.estado).toBe(EstadoGenerico.Inactivo);
    expect(variante.estado).toBe(EstadoGenerico.Inactivo);

    await cambiarEstado(idProducto, { estado: 'Activo' }).expect(409);
    await cambiarEstado(idProducto, { estado: 'Inactivo' }).expect(409);
    const borrador = await cambiarEstado(idProducto, { estado: 'Borrador' }).expect(200);
    expect(borrador.body.data.estado).toBe(EstadoProducto.Borrador);
  });

  it('no permite Activo -> Borrador ni reactivar la lista principal con el producto Activo (409)', async () => {
    const { producto } = await prepararActivable('Producto Estado Activo');
    const idProducto = producto.idProducto;
    await cambiarEstado(idProducto, { estado: 'Activo' }).expect(200);

    const aBorrador = await cambiarEstado(idProducto, { estado: 'Borrador' }).expect(409);
    expect(aBorrador.body.message).toContain(
      'Solo un producto Inactivo o Descontinuado puede volver a Borrador',
    );

    const lista = await http
      .patch(`/admin/productos/${idProducto}/listas-precio/${producto.idListaPrincipal}/estado`)
      .set(auth(tokenAdmin))
      .send({ estado: 'Activo' })
      .expect(409);
    expect(lista.body.message).toContain('solo se puede reactivar con el producto en Borrador');
  });

  it('serializa dos activaciones concurrentes como 200 + 200 idempotente', async () => {
    const { producto } = await prepararActivable('Producto Estado Carrera');
    const idProducto = producto.idProducto;

    const [res1, res2] = await Promise.all([
      cambiarEstado(idProducto, { estado: 'Activo' }),
      cambiarEstado(idProducto, { estado: 'Activo' }),
    ]);

    expect([res1.status, res2.status]).toEqual([200, 200]);

    // The winner writes fechaPublicacion; the loser observes the same value,
    // so the date is never rewritten by the concurrent activation.
    const fechaPublicacion = res1.body.data.fechaPublicacion as string;
    expect(fechaPublicacion).toBeTruthy();
    expect(res2.body.data.fechaPublicacion).toBe(fechaPublicacion);

    const fila = await prisma.producto.findUniqueOrThrow({
      where: { idProducto },
      select: { estado: true, fechaPublicacion: true },
    });
    expect(fila.estado).toBe(EstadoProducto.Activo);
    expect(fila.fechaPublicacion?.toISOString()).toBe(fechaPublicacion);

    // A later idempotent call still returns the original publication date.
    const tercera = await cambiarEstado(idProducto, { estado: 'Activo' }).expect(200);
    expect(tercera.body.data.fechaPublicacion).toBe(fechaPublicacion);
  });

  it('provoca los triggers reales de activación, cascada y lista principal (SQL directo)', async () => {
    const sinHijos = await crearProductoApi('Producto Estado Trigger', attrColorId);
    await expect(
      prisma.$executeRaw`
        UPDATE producto SET estado = 'Activo'
         WHERE id_producto = ${sinHijos.idProducto}
      `,
    ).rejects.toThrow(/presentación activa con precio en la lista principal/);

    const { producto } = await prepararActivable('Producto Estado Trigger Cascada');
    await cambiarEstado(producto.idProducto, { estado: 'Activo' }).expect(200);

    await expect(
      prisma.$executeRaw`
        UPDATE lista_precio SET estado = 'Inactivo'
         WHERE id_lista_precio = ${producto.idListaPrincipal}
      `,
    ).rejects.toThrow(/La lista principal no se puede desactivar/);

    await prisma.$executeRaw`
      UPDATE producto SET estado = 'Inactivo'
       WHERE id_producto = ${producto.idProducto}
    `;

    const [variante, lista] = await Promise.all([
      prisma.productoVariante.findFirstOrThrow({
        where: { idProducto: producto.idProducto },
        select: { estado: true },
      }),
      prisma.listaPrecio.findUniqueOrThrow({
        where: { idListaPrecio: producto.idListaPrincipal },
        select: { estado: true },
      }),
    ]);
    expect(variante.estado).toBe(EstadoGenerico.Inactivo);
    expect(lista.estado).toBe(EstadoGenerico.Inactivo);
  });
});
