import { PrismaClient, TipoMovimiento } from '@prisma/client';
import { PrismaNeon } from '@prisma/adapter-neon';

/**
 * Coverage for the database rules that had no e2e test yet:
 *   - trg_producto_categoria_hoja (rule 19, raw INSERT)
 *   - movimiento_inventario immutability (rule 14, UPDATE/DELETE)
 *   - pedido.total = sum(pedido_detalle.total_linea) (rule 21, deferred trigger)
 *
 * Runs against a throwaway Neon branch; catalog rows have no-delete triggers,
 * so the suite never deletes its fixtures. Names carry a unique suffix.
 */
const TEST_URL = process.env.TEST_DATABASE_URL;
const describeDb = TEST_URL ? describe : describe.skip;

type Fixture = {
  idProducto: number;
  idListaPrincipal: number;
  idPresentacion: number;
  idVariante: number;
  sku: string;
  salto: number;
  minimo: number;
  nombrePresentacion: string;
};

describeDb('Reglas de base de datos pendientes (e2e)', () => {
  let prisma: PrismaClient;

  const sufijo = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;

  let usuarioId = 0;
  let categoriaHojaId = 0;
  let categoriaPadreId = 0;
  let attrColorId = 0;
  let valorRojoId = 0;
  let fixture: Fixture;

  async function crearFixture(): Promise<Fixture> {
    const producto = await prisma.producto.create({
      data: {
        idCategoria: categoriaHojaId,
        idAtributoPrincipal: attrColorId,
        nombre: `Producto Reglas ${sufijo}`,
        slug: `producto-reglas-${sufijo}`,
      },
      select: { idProducto: true },
    });

    const fila = await prisma.producto.findUniqueOrThrow({
      where: { idProducto: producto.idProducto },
      select: { idListaPrincipal: true },
    });
    const idListaPrincipal = fila.idListaPrincipal;
    if (idListaPrincipal === null)
      throw new Error('El producto de prueba no tiene lista principal.');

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
        select: { idPresentacion: true, nombre: true, salto: true, minimo: true },
      });
      await tx.precioPresentacion.create({
        data: {
          idListaPrecio: idListaPrincipal,
          idPresentacion: creada.idPresentacion,
          precioUnitario: '10.0000',
        },
      });
      return creada;
    });

    const variante = await prisma.productoVariante.create({
      data: {
        idProducto: producto.idProducto,
        idListaPrecio: idListaPrincipal,
        idValor: valorRojoId,
        sku: '',
      },
      select: { idVariante: true, sku: true },
    });

    await prisma.producto.update({
      where: { idProducto: producto.idProducto },
      data: { estado: 'Activo' },
    });

    return {
      idProducto: producto.idProducto,
      idListaPrincipal,
      idPresentacion: presentacion.idPresentacion,
      idVariante: variante.idVariante,
      sku: variante.sku,
      salto: presentacion.salto,
      minimo: presentacion.minimo,
      nombrePresentacion: presentacion.nombre,
    };
  }

  beforeAll(async () => {
    prisma = new PrismaClient({
      adapter: new PrismaNeon({ connectionString: TEST_URL!, connectionTimeoutMillis: 15_000 }),
    });

    usuarioId = (
      await prisma.usuario.create({
        data: {
          nombre: `Usuario Reglas ${sufijo}`,
          email: `reglas-${sufijo}@example.com`,
          rol: 'ADMIN',
        },
        select: { id_usuario: true },
      })
    ).id_usuario;

    const hoja = await prisma.categoria.create({
      data: { nombre: `Catálogo Reglas Hoja ${sufijo}`, slug: `cat-reglas-hoja-${sufijo}` },
      select: { idCategoria: true },
    });
    categoriaHojaId = hoja.idCategoria;

    const padre = await prisma.categoria.create({
      data: { nombre: `Catálogo Reglas Padre ${sufijo}`, slug: `cat-reglas-padre-${sufijo}` },
      select: { idCategoria: true },
    });
    categoriaPadreId = padre.idCategoria;

    await prisma.categoria.create({
      data: {
        nombre: `Catálogo Reglas Hija ${sufijo}`,
        slug: `cat-reglas-hija-${sufijo}`,
        idCategoriaPadre: categoriaPadreId,
      },
      select: { idCategoria: true },
    });

    const color = await prisma.atributo.create({
      data: {
        nombre: `Color Reglas ${sufijo}`,
        tipo: 'TEXTO',
        tipoVisualizacion: 'color',
      },
      select: { idAtributo: true },
    });
    attrColorId = color.idAtributo;

    const rojo = await prisma.valorAtributo.create({
      data: { idAtributo: attrColorId, valor: `Rojo Reglas ${sufijo}`, visualValue: '#FF0000' },
      select: { idValor: true },
    });
    valorRojoId = rojo.idValor;

    fixture = await crearFixture();
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it('rechaza por SQL directo un producto colgado de una categoría con subcategorías', async () => {
    await expect(
      prisma.$executeRaw`
        INSERT INTO producto (id_categoria, nombre, slug)
        VALUES (${categoriaPadreId}, ${`Producto No Hoja ${sufijo}`}, ${`producto-no-hoja-${sufijo}`})
      `,
    ).rejects.toThrow(/categorías hoja/);
  });

  it('mantiene inmutable movimiento_inventario frente a UPDATE y DELETE', async () => {
    const movimiento = await prisma.movimientoInventario.create({
      data: {
        idVariante: fixture.idVariante,
        idUsuario: usuarioId,
        tipo: TipoMovimiento.Ajuste,
        cantidad: 1,
        stockAnterior: 0,
        stockNuevo: 1,
        motivo: `Movimiento inmutable ${sufijo}`,
      },
      select: { idMovimiento: true },
    });

    await expect(
      prisma.$executeRaw`
        UPDATE movimiento_inventario
           SET motivo = 'alterado'
         WHERE id_movimiento = ${movimiento.idMovimiento}
      `,
    ).rejects.toThrow(/movimiento_inventario es inmutable/);

    await expect(
      prisma.$executeRaw`
        DELETE FROM movimiento_inventario
         WHERE id_movimiento = ${movimiento.idMovimiento}
      `,
    ).rejects.toThrow(/movimiento_inventario es inmutable/);

    const fila = await prisma.movimientoInventario.findUniqueOrThrow({
      where: { idMovimiento: movimiento.idMovimiento },
      select: { motivo: true, cantidad: true },
    });
    expect(fila).toEqual({ motivo: `Movimiento inmutable ${sufijo}`, cantidad: 1 });
  });

  it('acepta un pedido cuyo total coincide con la suma de sus líneas', async () => {
    const pedido = await prisma.$transaction(async (tx) => {
      return tx.pedido.create({
        data: {
          idUsuario: usuarioId,
          total: '10.00',
          nombreContacto: `Contacto Reglas ${sufijo}`,
          telefonoContacto: '70000000',
          items: {
            create: [
              {
                idVariante: fixture.idVariante,
                idPresentacion: fixture.idPresentacion,
                idListaPrecio: fixture.idListaPrincipal,
                cantidad: 1,
                precioUnitario: '10.0000',
                totalLinea: '10.00',
                saltoUsado: fixture.salto,
                minimoUsado: fixture.minimo,
                presentacionNombre: fixture.nombrePresentacion,
                listaPrecioNombre: 'Principal',
                nombreProductoSnapshot: `Producto Reglas ${sufijo}`,
                skuSnapshot: fixture.sku,
              },
            ],
          },
        },
        select: { idPedido: true },
      });
    });

    const guardado = await prisma.pedido.findUniqueOrThrow({
      where: { idPedido: pedido.idPedido },
      select: { total: true, items: { select: { totalLinea: true } } },
    });
    expect(Number(guardado.total)).toBe(10);
    expect(guardado.items).toHaveLength(1);
    expect(Number(guardado.items[0].totalLinea)).toBe(10);
  });

  it('rechaza al commit un pedido cuyo total no coincide con la suma de sus líneas', async () => {
    const nombreContacto = `Mismatch Reglas ${sufijo}`;

    await expect(
      prisma.$transaction(async (tx) => {
        return tx.pedido.create({
          data: {
            idUsuario: usuarioId,
            total: '10.00',
            nombreContacto,
            telefonoContacto: '70000000',
            items: {
              create: [
                {
                  idVariante: fixture.idVariante,
                  idPresentacion: fixture.idPresentacion,
                  idListaPrecio: fixture.idListaPrincipal,
                  cantidad: 1,
                  precioUnitario: '5.0000',
                  totalLinea: '5.00',
                  saltoUsado: fixture.salto,
                  minimoUsado: fixture.minimo,
                  presentacionNombre: fixture.nombrePresentacion,
                  listaPrecioNombre: 'Principal',
                  nombreProductoSnapshot: `Producto Reglas ${sufijo}`,
                  skuSnapshot: fixture.sku,
                },
              ],
            },
          },
        });
      }),
    ).rejects.toThrow(/pedido\.total .* debe ser igual a la suma de pedido_detalle\.total_linea/);

    // The failed commit must not leave a partial order behind.
    const pedidos = await prisma.pedido.count({ where: { nombreContacto } });
    expect(pedidos).toBe(0);
  });
});
