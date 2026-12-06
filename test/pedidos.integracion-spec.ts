import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { MetodoEntrega, PrismaClient, TipoMovimiento } from '@prisma/client';
import { PrismaNeon } from '@prisma/adapter-neon';
import { InventarioService } from '../src/modules/pedidos/inventario.service.js';
import { PedidosService } from '../src/modules/pedidos/pedidos.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

/**
 * Real integration tests for the order flow against a throwaway Neon branch
 * that already has both migrations applied.
 *
 *   TEST_DATABASE_URL="postgresql://…@…-pooler.…/neondb?sslmode=require" \
 *     pnpm test:e2e
 *
 * Without TEST_DATABASE_URL the suite is skipped, so `pnpm test:e2e` stays
 * green locally. Never point TEST_DATABASE_URL at production. Data is NOT
 * deleted afterwards (catalog rows have no-delete triggers); a run must use a
 * disposable branch. Names carry a unique suffix so the suite can run twice.
 */
const TEST_URL = process.env.TEST_DATABASE_URL;
const describeDb = TEST_URL ? describe : describe.skip;

describeDb('PedidosService — escenarios Globos (integración)', () => {
  let prisma: PrismaClient;
  let pedidos: PedidosService;
  let inventario: InventarioService;

  const suf = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const PRECIO_UNIDAD = '0.33';
  const PRECIO_PAQUETE = '30.0000';

  let clienteId: number;
  let empleadoId: number;
  let puntoId: number;
  let colorId: number;

  // Producto "Globos burbuja"
  let burbujaId: number;
  let burbujaPrincipalLista: number;
  let burbujaUnidad: number;
  let burbujaPaquete: number;
  let varBurbujaRojo: { idVariante: number; sku: string };
  let varBurbujaAzul: { idVariante: number; sku: string };
  let varBurbujaDorado: { idVariante: number; sku: string };
  let varBurbujaVerdeMayorista: { idVariante: number; sku: string };

  // Producto "Globos foil"
  let foilProductoId: number;
  let foilPrincipalLista: number;
  let foilPaquete: number;
  let varFoilAzul: { idVariante: number; sku: string };
  let varFoilRojo: { idVariante: number; sku: string };
  let varFoilDorado: { idVariante: number; sku: string };

  let datosBase: {
    nombreContacto: string;
    telefonoContacto: string;
    metodoEntrega: MetodoEntrega;
    idPuntoEntrega: number;
  };

  async function crearProducto(nombre: string, slug: string, idCategoria: number) {
    const creado = await prisma.producto.create({
      data: { idCategoria, idAtributoPrincipal: colorId, nombre, slug },
    });
    // id_lista_principal is set by an AFTER INSERT trigger, not visible in
    // RETURNING; re-read the row.
    return prisma.producto.findUniqueOrThrow({ where: { idProducto: creado.idProducto } });
  }

  async function crearPresentacion(
    idProducto: number,
    nombre: string,
    unidadesReferencia: number,
    salto: number,
    minimo: number,
    principal: boolean,
    idListaPrincipal: number,
    precio: string,
  ) {
    return prisma.$transaction(async (tx) => {
      const pres = await tx.presentacion.create({
        data: { idProducto, nombre, unidadesReferencia, salto, minimo, principal },
      });
      await tx.precioPresentacion.create({
        data: {
          idListaPrecio: idListaPrincipal,
          idPresentacion: pres.idPresentacion,
          precioUnitario: precio,
        },
      });
      return pres;
    });
  }

  function crearVariante(idProducto: number, idListaPrecio: number, idValor: number) {
    return prisma.productoVariante.create({
      data: { idProducto, idListaPrecio, idValor, sku: '' },
      select: { idVariante: true, sku: true },
    });
  }

  function stockDe(idVariante: number) {
    return prisma.inventario
      .findUniqueOrThrow({ where: { idVariante } })
      .then((i) => i.stockActual);
  }

  function ingresarStock(idVariante: number, cantidad: number) {
    return inventario.registrarMovimientoManual(empleadoId, {
      idVariante,
      tipo: TipoMovimiento.IngresoInicial,
      cantidad,
    });
  }

  async function vaciarCarrito(idUsuario: number) {
    const carrito = await prisma.carrito.findUnique({ where: { idUsuario } });
    if (carrito)
      await prisma.carritoDetalle.deleteMany({ where: { idCarrito: carrito.idCarrito } });
  }

  async function ponerEnCarrito(
    idUsuario: number,
    items: { idVariante: number; idPresentacion: number; cantidad: number }[],
  ) {
    const carrito = await prisma.carrito.upsert({
      where: { idUsuario },
      create: { idUsuario },
      update: {},
    });
    for (const item of items) {
      await prisma.carritoDetalle.create({
        data: {
          idCarrito: carrito.idCarrito,
          idVariante: item.idVariante,
          idPresentacion: item.idPresentacion,
          cantidad: item.cantidad,
        },
      });
    }
  }

  async function crearPedidoCon(
    items: { idVariante: number; idPresentacion: number; cantidad: number }[],
  ) {
    await vaciarCarrito(clienteId);
    await ponerEnCarrito(clienteId, items);
    return pedidos.crearPedido(clienteId, datosBase);
  }

  /**
   * Inserts a PENDIENTE order straight into the database, bypassing the
   * service. Used to seed states the service would refuse to create, so the
   * confirmation guard can be tested in isolation.
   */
  async function insertarPedidoPendiente(
    idVariante: number,
    idPresentacion: number,
    cantidad: number,
  ) {
    const presentacion = await prisma.presentacion.findUniqueOrThrow({
      where: { idPresentacion },
    });
    const variante = await prisma.productoVariante.findUniqueOrThrow({
      where: { idVariante },
      include: { listaPrecio: true },
    });
    const producto = await prisma.producto.findUniqueOrThrow({
      where: { idProducto: presentacion.idProducto },
    });
    return prisma.pedido.create({
      data: {
        idUsuario: clienteId,
        total: '0.00',
        nombreContacto: 'Cliente Test',
        telefonoContacto: '70000000',
        items: {
          create: [
            {
              idVariante,
              idPresentacion,
              idListaPrecio: variante.idListaPrecio,
              cantidad,
              precioUnitario: '10.0000',
              totalLinea: '0.00',
              saltoUsado: presentacion.salto,
              minimoUsado: presentacion.minimo,
              presentacionNombre: presentacion.nombre,
              listaPrecioNombre: variante.listaPrecio.nombre,
              nombreProductoSnapshot: producto.nombre,
              skuSnapshot: variante.sku,
            },
          ],
        },
      },
      include: { items: true },
    });
  }

  beforeAll(async () => {
    prisma = new PrismaClient({
      adapter: new PrismaNeon({ connectionString: TEST_URL!, connectionTimeoutMillis: 15_000 }),
    });

    const moduleRef = await Test.createTestingModule({
      providers: [
        PedidosService,
        InventarioService,
        { provide: PrismaService, useValue: prisma },
        // The services read transaction limits from config; the default is fine.
        {
          provide: ConfigService,
          useValue: { get: (_clave: string, porDefecto: unknown) => porDefecto },
        },
      ],
    }).compile();
    pedidos = moduleRef.get(PedidosService);
    inventario = moduleRef.get(InventarioService);

    clienteId = (
      await prisma.usuario.create({
        data: { nombre: 'Cliente', email: `cliente-${suf}@example.com`, rol: 'CLIENTE' },
      })
    ).id_usuario;
    empleadoId = (
      await prisma.usuario.create({
        data: { nombre: 'Empleado', email: `empleado-${suf}@example.com`, rol: 'EMPLEADO' },
      })
    ).id_usuario;
    puntoId = (
      await prisma.puntoEntrega.create({
        data: { nombre: `Punto ${suf}`, tipo: 'RECOJO_TIENDA' },
      })
    ).idPuntoEntrega;

    datosBase = {
      nombreContacto: 'Cliente Test',
      telefonoContacto: '70000000',
      metodoEntrega: MetodoEntrega.RECOJO_TIENDA,
      idPuntoEntrega: puntoId,
    };

    // Category tree: a root with two leaf children (products hang from leaves).
    const raiz = await prisma.categoria.create({
      data: { nombre: `Globos ${suf}`, slug: `globos-${suf}` },
    });
    const catBurbuja = await prisma.categoria.create({
      data: {
        idCategoriaPadre: raiz.idCategoria,
        nombre: `Burbuja ${suf}`,
        slug: `burbuja-${suf}`,
      },
    });
    const catFoil = await prisma.categoria.create({
      data: { idCategoriaPadre: raiz.idCategoria, nombre: `Foil ${suf}`, slug: `foil-${suf}` },
    });

    // Shared principal attribute: Color.
    const color = await prisma.atributo.create({
      data: { nombre: `Color ${suf}`, tipo: 'TEXTO', tipoVisualizacion: 'color' },
    });
    colorId = color.idAtributo;
    const rojo = await prisma.valorAtributo.create({
      data: { idAtributo: colorId, valor: 'Rojo' },
    });
    const azul = await prisma.valorAtributo.create({
      data: { idAtributo: colorId, valor: 'Azul' },
    });
    const dorado = await prisma.valorAtributo.create({
      data: { idAtributo: colorId, valor: 'Dorado' },
    });
    const verde = await prisma.valorAtributo.create({
      data: { idAtributo: colorId, valor: 'Verde' },
    });

    // ---- Globos burbuja ----
    const burbuja = await crearProducto(
      `Globos burbuja ${suf}`,
      `burbuja-prod-${suf}`,
      catBurbuja.idCategoria,
    );
    burbujaId = burbuja.idProducto;
    burbujaPrincipalLista = burbuja.idListaPrincipal!;
    burbujaUnidad = (
      await crearPresentacion(
        burbujaId,
        'Unidad',
        1,
        1,
        1,
        true,
        burbujaPrincipalLista,
        PRECIO_UNIDAD,
      )
    ).idPresentacion;
    burbujaPaquete = (
      await crearPresentacion(
        burbujaId,
        'Paquete x100',
        100,
        100,
        100,
        false,
        burbujaPrincipalLista,
        PRECIO_PAQUETE,
      )
    ).idPresentacion;

    varBurbujaRojo = await crearVariante(burbujaId, burbujaPrincipalLista, rojo.idValor);
    varBurbujaAzul = await crearVariante(burbujaId, burbujaPrincipalLista, azul.idValor);
    varBurbujaDorado = await crearVariante(burbujaId, burbujaPrincipalLista, dorado.idValor);

    // Secondary list "Mayorista" with a price only for "Unidad".
    const mayorista = await prisma.listaPrecio.create({
      data: { idProducto: burbujaId, nombre: 'Mayorista', orden: 1 },
    });
    await prisma.precioPresentacion.create({
      data: {
        idListaPrecio: mayorista.idListaPrecio,
        idPresentacion: burbujaUnidad,
        precioUnitario: '0.25',
      },
    });
    varBurbujaVerdeMayorista = await crearVariante(
      burbujaId,
      mayorista.idListaPrecio,
      verde.idValor,
    );

    // ---- Globos foil ----
    const foil = await crearProducto(`Globos foil ${suf}`, `foil-prod-${suf}`, catFoil.idCategoria);
    foilProductoId = foil.idProducto;
    foilPrincipalLista = foil.idListaPrincipal!;
    await crearPresentacion(
      foil.idProducto,
      'Unidad',
      1,
      1,
      1,
      true,
      foilPrincipalLista,
      PRECIO_UNIDAD,
    );
    foilPaquete = (
      await crearPresentacion(
        foil.idProducto,
        'Paquete x100',
        100,
        100,
        100,
        false,
        foilPrincipalLista,
        PRECIO_PAQUETE,
      )
    ).idPresentacion;

    varFoilAzul = await crearVariante(foil.idProducto, foilPrincipalLista, azul.idValor);
    varFoilRojo = await crearVariante(foil.idProducto, foilPrincipalLista, rojo.idValor);
    varFoilDorado = await crearVariante(foil.idProducto, foilPrincipalLista, dorado.idValor);

    // Activate both products (rule 18: needs an active presentation + price).
    await prisma.producto.update({ where: { idProducto: burbujaId }, data: { estado: 'Activo' } });
    await prisma.producto.update({
      where: { idProducto: foil.idProducto },
      data: { estado: 'Activo' },
    });

    // Initial stock.
    await ingresarStock(varBurbujaRojo.idVariante, 200);
    await ingresarStock(varBurbujaAzul.idVariante, 1);
    await ingresarStock(varBurbujaDorado.idVariante, 50);
    await ingresarStock(varFoilAzul.idVariante, 200);
    await ingresarStock(varFoilDorado.idVariante, 50);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('crea el pedido desde el carrito con snapshots y total redondeado hacia arriba', async () => {
    const stockRojoAntes = await stockDe(varBurbujaRojo.idVariante);
    const stockFoilAntes = await stockDe(varFoilAzul.idVariante);

    const pedido = await crearPedidoCon([
      { idVariante: varBurbujaRojo.idVariante, idPresentacion: burbujaUnidad, cantidad: 3 },
      { idVariante: varFoilAzul.idVariante, idPresentacion: foilPaquete, cantidad: 100 },
    ]);

    expect(pedido.estado).toBe('PENDIENTE');
    // 3 x 0.33 = 0.99 -> 1.00 ; 100 x 30 = 3000.00
    expect(Number(pedido.total)).toBe(3001);
    expect(pedido.items).toHaveLength(2);

    const lineaBurbuja = pedido.items.find((i) => i.idVariante === varBurbujaRojo.idVariante)!;
    expect(Number(lineaBurbuja.totalLinea)).toBe(1);
    expect(Number(lineaBurbuja.precioUnitario)).toBe(0.33);
    expect(lineaBurbuja.skuSnapshot).toBe(varBurbujaRojo.sku);
    expect(lineaBurbuja.presentacionNombre).toBe('Unidad');
    expect(lineaBurbuja.valorAtributoPrincipalSnapshot).toBe('Rojo');
    expect(lineaBurbuja.nombreProductoSnapshot).toContain('Globos burbuja');

    // Cart was emptied; stock untouched.
    const carrito = await prisma.carrito.findUniqueOrThrow({ where: { idUsuario: clienteId } });
    expect(await prisma.carritoDetalle.count({ where: { idCarrito: carrito.idCarrito } })).toBe(0);
    expect(await stockDe(varBurbujaRojo.idVariante)).toBe(stockRojoAntes);
    expect(await stockDe(varFoilAzul.idVariante)).toBe(stockFoilAntes);
  });

  it('confirma el pedido: descuenta stock y crea movimientos Venta con stock anterior/nuevo', async () => {
    const pedido = await crearPedidoCon([
      { idVariante: varBurbujaRojo.idVariante, idPresentacion: burbujaUnidad, cantidad: 3 },
      { idVariante: varFoilAzul.idVariante, idPresentacion: foilPaquete, cantidad: 100 },
    ]);
    const stockRojoAntes = await stockDe(varBurbujaRojo.idVariante);
    const stockFoilAntes = await stockDe(varFoilAzul.idVariante);

    const confirmado = await pedidos.confirmarPedido(pedido.idPedido, empleadoId);
    expect(confirmado.estado).toBe('CONFIRMADO');
    expect(confirmado.idUsuarioConfirmo).toBe(empleadoId);

    expect(await stockDe(varBurbujaRojo.idVariante)).toBe(stockRojoAntes - 3);
    expect(await stockDe(varFoilAzul.idVariante)).toBe(stockFoilAntes - 100);

    const movimientos = await prisma.movimientoInventario.findMany({
      where: { idPedidoDetalle: { in: pedido.items.map((i) => i.idDetalle) } },
    });
    expect(movimientos).toHaveLength(2);
    expect(movimientos.every((m) => m.tipo === 'Venta')).toBe(true);
    const movBurbuja = movimientos.find((m) => m.idVariante === varBurbujaRojo.idVariante)!;
    expect(movBurbuja.cantidad).toBe(-3);
    expect(movBurbuja.stockAnterior).toBe(stockRojoAntes);
    expect(movBurbuja.stockNuevo).toBe(stockRojoAntes - 3);
  });

  it('no confirma si no hay stock suficiente (rollback, sin movimientos)', async () => {
    // varBurbujaAzul has stock 1 and the order asks for 3.
    const pedido = await crearPedidoCon([
      { idVariante: varBurbujaAzul.idVariante, idPresentacion: burbujaUnidad, cantidad: 3 },
    ]);
    const stockAntes = await stockDe(varBurbujaAzul.idVariante);

    await expect(pedidos.confirmarPedido(pedido.idPedido, empleadoId)).rejects.toThrow(
      /Stock insuficiente/,
    );

    const recargado = await prisma.pedido.findUniqueOrThrow({
      where: { idPedido: pedido.idPedido },
    });
    expect(recargado.estado).toBe('PENDIENTE');
    expect(await stockDe(varBurbujaAzul.idVariante)).toBe(stockAntes);
    expect(
      await prisma.movimientoInventario.count({
        where: { idPedidoDetalle: { in: pedido.items.map((i) => i.idDetalle) } },
      }),
    ).toBe(0);
  });

  it('no confirma si la cantidad no respeta el salto/minimo', async () => {
    const pedido = await insertarPedidoPendiente(varFoilDorado.idVariante, foilPaquete, 50);
    await expect(pedidos.confirmarPedido(pedido.idPedido, empleadoId)).rejects.toThrow(
      /múltiplo de 100/,
    );
  });

  it('cancela un pedido PENDIENTE sin tocar el stock', async () => {
    const pedido = await crearPedidoCon([
      { idVariante: varBurbujaRojo.idVariante, idPresentacion: burbujaUnidad, cantidad: 3 },
    ]);
    const stockAntes = await stockDe(varBurbujaRojo.idVariante);

    const cancelado = await pedidos.cancelarPedido(pedido.idPedido, empleadoId, {
      motivo: 'prueba',
    });
    expect(cancelado.estado).toBe('CANCELADO');
    expect(cancelado.motivoCancelacion).toBe('prueba');
    expect(await stockDe(varBurbujaRojo.idVariante)).toBe(stockAntes);
  });

  it('cancela un pedido CONFIRMADO y devuelve el stock con ReversionCancelacion', async () => {
    const pedido = await crearPedidoCon([
      { idVariante: varBurbujaRojo.idVariante, idPresentacion: burbujaUnidad, cantidad: 3 },
    ]);
    const stockAntes = await stockDe(varBurbujaRojo.idVariante);
    await pedidos.confirmarPedido(pedido.idPedido, empleadoId);
    expect(await stockDe(varBurbujaRojo.idVariante)).toBe(stockAntes - 3);

    const cancelado = await pedidos.cancelarPedido(pedido.idPedido, empleadoId, {
      motivo: 'arrepentido',
    });
    expect(cancelado.estado).toBe('CANCELADO');
    expect(await stockDe(varBurbujaRojo.idVariante)).toBe(stockAntes);

    const reversion = await prisma.movimientoInventario.findMany({
      where: {
        idPedidoDetalle: { in: pedido.items.map((i) => i.idDetalle) },
        tipo: 'ReversionCancelacion',
      },
    });
    expect(reversion).toHaveLength(1);
    expect(reversion[0].cantidad).toBe(3);
  });

  it('entrega un pedido CONFIRMADO y luego no permite cancelarlo', async () => {
    const pedido = await crearPedidoCon([
      { idVariante: varBurbujaRojo.idVariante, idPresentacion: burbujaUnidad, cantidad: 3 },
    ]);
    await pedidos.confirmarPedido(pedido.idPedido, empleadoId);

    const entregado = await pedidos.entregarPedido(pedido.idPedido);
    expect(entregado.estado).toBe('ENTREGADO');
    expect(entregado.fechaEntrega).not.toBeNull();

    await expect(pedidos.cancelarPedido(pedido.idPedido, empleadoId, {})).rejects.toThrow(
      /entregado/,
    );
  });

  it('rechaza crear un pedido con el carrito vacío', async () => {
    await vaciarCarrito(clienteId);
    await expect(pedidos.crearPedido(clienteId, datosBase)).rejects.toThrow(/carrito está vacío/);
  });

  it('rechaza crear un pedido cuando no hay precio para esa lista/color', async () => {
    await vaciarCarrito(clienteId);
    await ponerEnCarrito(clienteId, [
      {
        idVariante: varBurbujaVerdeMayorista.idVariante,
        idPresentacion: burbujaPaquete,
        cantidad: 100,
      },
    ]);
    await expect(pedidos.crearPedido(clienteId, datosBase)).rejects.toThrow(/No disponible/);
  });

  it('movimientos manuales: exige motivo y no permite stock negativo', async () => {
    await expect(
      inventario.registrarMovimientoManual(empleadoId, {
        idVariante: varFoilRojo.idVariante,
        tipo: TipoMovimiento.Merma,
        cantidad: -1,
      }),
    ).rejects.toThrow(/requiere un motivo/);

    await expect(
      inventario.registrarMovimientoManual(empleadoId, {
        idVariante: varFoilRojo.idVariante,
        tipo: TipoMovimiento.Ajuste,
        cantidad: -1,
        motivo: 'ajuste',
      }),
    ).rejects.toThrow(/negativo/);
  });

  it('regla 22: una variante inactiva solo admite Ajuste, Merma o ReversionCancelacion', async () => {
    await prisma.productoVariante.update({
      where: { idVariante: varFoilRojo.idVariante },
      data: { estado: 'Inactivo' },
    });
    await expect(ingresarStock(varFoilRojo.idVariante, 10)).rejects.toThrow(/inactiva/);
  });

  it('regla 22: cancela un CONFIRMADO con la variante inactiva (ReversionCancelacion permitida)', async () => {
    const pedido = await crearPedidoCon([
      { idVariante: varBurbujaRojo.idVariante, idPresentacion: burbujaUnidad, cantidad: 3 },
    ]);
    const stockAntes = await stockDe(varBurbujaRojo.idVariante);
    await pedidos.confirmarPedido(pedido.idPedido, empleadoId);
    expect(await stockDe(varBurbujaRojo.idVariante)).toBe(stockAntes - 3);

    await prisma.productoVariante.update({
      where: { idVariante: varBurbujaRojo.idVariante },
      data: { estado: 'Inactivo' },
    });
    const inactiva = await prisma.productoVariante.findUniqueOrThrow({
      where: { idVariante: varBurbujaRojo.idVariante },
    });
    expect(inactiva.estado).toBe('Inactivo');

    const cancelado = await pedidos.cancelarPedido(pedido.idPedido, empleadoId, {
      motivo: 'variante inactiva',
    });
    expect(cancelado.estado).toBe('CANCELADO');
    expect(await stockDe(varBurbujaRojo.idVariante)).toBe(stockAntes);

    const reversion = await prisma.movimientoInventario.findMany({
      where: {
        idPedidoDetalle: { in: pedido.items.map((i) => i.idDetalle) },
        tipo: 'ReversionCancelacion',
      },
    });
    expect(reversion).toHaveLength(1);
    expect(reversion[0].cantidad).toBe(3);
  });

  it('regla 22: cancela un CONFIRMADO con el producto inactivo (cascada regla 17)', async () => {
    await ingresarStock(varFoilAzul.idVariante, 100);
    const pedido = await crearPedidoCon([
      { idVariante: varFoilAzul.idVariante, idPresentacion: foilPaquete, cantidad: 100 },
    ]);
    const stockAntes = await stockDe(varFoilAzul.idVariante);
    await pedidos.confirmarPedido(pedido.idPedido, empleadoId);
    expect(await stockDe(varFoilAzul.idVariante)).toBe(stockAntes - 100);

    await prisma.producto.update({
      where: { idProducto: foilProductoId },
      data: { estado: 'Inactivo' },
    });
    const varianteCascada = await prisma.productoVariante.findUniqueOrThrow({
      where: { idVariante: varFoilAzul.idVariante },
    });
    expect(varianteCascada.estado).toBe('Inactivo');

    const cancelado = await pedidos.cancelarPedido(pedido.idPedido, empleadoId, {
      motivo: 'producto inactivo',
    });
    expect(cancelado.estado).toBe('CANCELADO');
    expect(await stockDe(varFoilAzul.idVariante)).toBe(stockAntes);

    const reversion = await prisma.movimientoInventario.findMany({
      where: {
        idPedidoDetalle: { in: pedido.items.map((i) => i.idDetalle) },
        tipo: 'ReversionCancelacion',
      },
    });
    expect(reversion).toHaveLength(1);
    expect(reversion[0].cantidad).toBe(100);
  });

  // ---- Concurrency ----
  // Two writers may collide on the same rows; Postgres can surface a transient
  // write conflict / transaction timeout. A domain conflict (ConflictException)
  // is deterministic and must never be retried.
  const CODIGOS_REINTENTO = new Set(['P2034', 'P2028']);
  async function conReintento<T>(fn: () => Promise<T>, intentos = 3): Promise<T> {
    let ultimo: unknown;
    for (let i = 0; i < intentos; i++) {
      try {
        return await fn();
      } catch (error) {
        const codigo = (error as { code?: string }).code;
        if (codigo && CODIGOS_REINTENTO.has(codigo)) {
          ultimo = error;
          continue;
        }
        throw error;
      }
    }
    throw ultimo;
  }

  // Every stock change is recorded as a movement, so the cached stock must
  // always equal the sum of movements for that variant.
  async function stockEsConsistente(idVariante: number) {
    const suma = await prisma.movimientoInventario.aggregate({
      where: { idVariante },
      _sum: { cantidad: true },
    });
    return (await stockDe(idVariante)) === (suma._sum.cantidad ?? 0);
  }

  it('dos confirmaciones simultáneas del mismo pedido: solo una gana', async () => {
    await ingresarStock(varBurbujaDorado.idVariante, 20);
    const pedido = await crearPedidoCon([
      { idVariante: varBurbujaDorado.idVariante, idPresentacion: burbujaUnidad, cantidad: 5 },
    ]);
    const stockAntes = await stockDe(varBurbujaDorado.idVariante);

    const resultados = await Promise.allSettled([
      conReintento(() => pedidos.confirmarPedido(pedido.idPedido, empleadoId)),
      conReintento(() => pedidos.confirmarPedido(pedido.idPedido, empleadoId)),
    ]);
    const exitos = resultados.filter((r) => r.status === 'fulfilled');

    expect(exitos).toHaveLength(1);
    expect(resultados.filter((r) => r.status === 'rejected')).toHaveLength(1);

    const recargado = await prisma.pedido.findUniqueOrThrow({
      where: { idPedido: pedido.idPedido },
    });
    expect(recargado.estado).toBe('CONFIRMADO');
    expect(await stockDe(varBurbujaDorado.idVariante)).toBe(stockAntes - 5);

    const ventas = await prisma.movimientoInventario.findMany({
      where: { idPedidoDetalle: { in: pedido.items.map((i) => i.idDetalle) }, tipo: 'Venta' },
    });
    expect(ventas).toHaveLength(1);
    expect(ventas[0].cantidad).toBe(-5);
    expect(await stockEsConsistente(varBurbujaDorado.idVariante)).toBe(true);
  });

  it('dos pedidos compiten por la misma variante con stock para uno solo', async () => {
    // varBurbujaAzul keeps stock 1: each order asks for exactly 1.
    const stockAntes = await stockDe(varBurbujaAzul.idVariante);
    const pedidoA = await crearPedidoCon([
      { idVariante: varBurbujaAzul.idVariante, idPresentacion: burbujaUnidad, cantidad: 1 },
    ]);
    const pedidoB = await crearPedidoCon([
      { idVariante: varBurbujaAzul.idVariante, idPresentacion: burbujaUnidad, cantidad: 1 },
    ]);

    const resultados = await Promise.allSettled([
      conReintento(() => pedidos.confirmarPedido(pedidoA.idPedido, empleadoId)),
      conReintento(() => pedidos.confirmarPedido(pedidoB.idPedido, empleadoId)),
    ]);
    expect(resultados.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const fallo = resultados.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(String(fallo.reason?.message ?? fallo.reason)).toMatch(/Stock insuficiente/);

    const stockFinal = await stockDe(varBurbujaAzul.idVariante);
    expect(stockFinal).toBeGreaterThanOrEqual(0);
    expect(stockFinal).toBe(stockAntes - 1);

    const estados = await prisma.pedido.findMany({
      where: { idPedido: { in: [pedidoA.idPedido, pedidoB.idPedido] } },
      select: { estado: true },
    });
    expect(estados.filter((p) => p.estado === 'CONFIRMADO')).toHaveLength(1);
    expect(estados.filter((p) => p.estado === 'PENDIENTE')).toHaveLength(1);
    expect(await stockEsConsistente(varBurbujaAzul.idVariante)).toBe(true);
  });

  it('confirmar y cancelar el mismo pedido a la vez: el estado final es coherente', async () => {
    await ingresarStock(varBurbujaDorado.idVariante, 10);
    const pedido = await crearPedidoCon([
      { idVariante: varBurbujaDorado.idVariante, idPresentacion: burbujaUnidad, cantidad: 2 },
    ]);
    const stockAntes = await stockDe(varBurbujaDorado.idVariante);

    const resultados = await Promise.allSettled([
      conReintento(() => pedidos.confirmarPedido(pedido.idPedido, empleadoId)),
      conReintento(() =>
        pedidos.cancelarPedido(pedido.idPedido, empleadoId, { motivo: 'carrera' }),
      ),
    ]);
    expect(resultados.some((r) => r.status === 'fulfilled')).toBe(true);

    const final = await prisma.pedido.findUniqueOrThrow({ where: { idPedido: pedido.idPedido } });
    const ventas = await prisma.movimientoInventario.count({
      where: { idPedidoDetalle: { in: pedido.items.map((i) => i.idDetalle) }, tipo: 'Venta' },
    });
    const reversiones = await prisma.movimientoInventario.count({
      where: {
        idPedidoDetalle: { in: pedido.items.map((i) => i.idDetalle) },
        tipo: 'ReversionCancelacion',
      },
    });

    if (final.estado === 'CONFIRMADO') {
      expect(await stockDe(varBurbujaDorado.idVariante)).toBe(stockAntes - 2);
      expect(ventas).toBe(1);
      expect(reversiones).toBe(0);
    } else {
      expect(final.estado).toBe('CANCELADO');
      // Either cancelled from PENDIENTE (no movements) or confirmed-then-cancelled.
      expect(await stockDe(varBurbujaDorado.idVariante)).toBe(stockAntes);
      expect(ventas).toBe(reversiones);
    }
    expect(await stockEsConsistente(varBurbujaDorado.idVariante)).toBe(true);
  });

  it('variante duplicada en dos presentaciones: descuenta y revierte la suma', async () => {
    const idVariante = varBurbujaDorado.idVariante;
    await ingresarStock(idVariante, 1000);
    const antes = await stockDe(idVariante);

    const pedido = await crearPedidoCon([
      { idVariante, idPresentacion: burbujaUnidad, cantidad: 2 },
      { idVariante, idPresentacion: burbujaPaquete, cantidad: 100 },
    ]);
    expect(pedido.items).toHaveLength(2);

    const confirmado = await pedidos.confirmarPedido(pedido.idPedido, empleadoId);
    expect(confirmado.estado).toBe('CONFIRMADO');
    expect(await stockDe(idVariante)).toBe(antes - 102);

    const movimientos = await prisma.movimientoInventario.findMany({
      where: {
        idPedidoDetalle: { in: pedido.items.map((item) => item.idDetalle) },
        tipo: 'Venta',
      },
      orderBy: { idMovimiento: 'asc' },
      select: { cantidad: true, stockAnterior: true, stockNuevo: true },
    });
    expect(movimientos.map((movimiento) => movimiento.cantidad)).toEqual([-2, -100]);
    expect(movimientos[0].stockAnterior).toBe(antes);
    expect(movimientos[1].stockAnterior).toBe(movimientos[0].stockNuevo);
    expect(movimientos[1].stockNuevo).toBe(antes - 102);
    expect(await stockEsConsistente(idVariante)).toBe(true);

    await pedidos.cancelarPedido(pedido.idPedido, empleadoId, { motivo: 'duplicada' });
    expect(await stockDe(idVariante)).toBe(antes);
    expect(await stockEsConsistente(idVariante)).toBe(true);
  });
});
