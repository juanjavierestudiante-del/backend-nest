import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { EstadoGenerico, Prisma, TipoMovimiento } from '@prisma/client';
import { PaginacionDto } from '../../common/dto/paginacion.dto.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { InventarioService } from '../pedidos/inventario.service.js';
import {
  ActualizarStockAdminDto,
  AjustarStockAdminDto,
} from './dto/inventario-admin.dto.js';

const VARIANTE_ADMIN_SELECT = {
  idVariante: true,
  idProducto: true,
  sku: true,
  estado: true,
  producto: {
    select: {
      idProducto: true,
      nombre: true,
      atributoPrincipal: { select: { nombre: true } },
      presentaciones: {
        where: { estado: EstadoGenerico.Activo },
        select: {
          idPresentacion: true,
          nombre: true,
          unidadesReferencia: true,
          principal: true,
          orden: true,
        },
        orderBy: { orden: 'asc' },
      },
    },
  },
  valor: { select: { valor: true } },
  marca: { select: { nombre: true } },
  inventario: {
    select: { stockActual: true, stockMinimo: true, stockMaximo: true },
  },
} satisfies Prisma.ProductoVarianteSelect;

type VarianteAdminRow = Prisma.ProductoVarianteGetPayload<{
  select: typeof VARIANTE_ADMIN_SELECT;
}>;

const NOMBRE_COMPLETO = (usuario: { nombre: string; apellido: string | null }): string =>
  [usuario.nombre, usuario.apellido].filter(Boolean).join(' ');

function mapearVariante(fila: VarianteAdminRow) {
  const inventario = fila.inventario ?? {
    stockActual: 0,
    stockMinimo: 0,
    stockMaximo: null,
  };
  const presentaciones = fila.producto.presentaciones.map((presentacion) => ({
    idPresentacion: presentacion.idPresentacion,
    nombre: presentacion.nombre,
    cantidadBase: presentacion.unidadesReferencia,
    principal: presentacion.principal,
    disponible: Math.floor(inventario.stockActual / Math.max(1, presentacion.unidadesReferencia)),
  }));

  return {
    idProducto: fila.idProducto,
    producto: fila.producto.nombre,
    idVariante: fila.idVariante,
    sku: fila.sku,
    marca: fila.marca?.nombre ?? null,
    unidad: null,
    estado: fila.estado,
    stockActual: inventario.stockActual,
    stockMinimo: inventario.stockMinimo,
    stockMaximo: inventario.stockMaximo,
    tieneRegistro: fila.inventario !== null,
    productoInfo: { idProducto: fila.idProducto, nombre: fila.producto.nombre },
    atributoPrincipal: fila.producto.atributoPrincipal
      ? {
          nombre: fila.producto.atributoPrincipal.nombre,
          valor: fila.valor?.valor ?? null,
        }
      : null,
    inventario,
    presentaciones,
  };
}

@Injectable()
export class InventarioAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventarioService: InventarioService,
  ) {}

  async listar(paginacion: PaginacionDto) {
    const { page, limit } = paginacion;
    const [total, filas] = await this.prisma.$transaction([
      this.prisma.productoVariante.count(),
      this.prisma.productoVariante.findMany({
        select: VARIANTE_ADMIN_SELECT,
        orderBy: { sku: 'asc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);

    return {
      items: filas.map(mapearVariante),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  async alertas() {
    const filas = await this.prisma.productoVariante.findMany({
      select: VARIANTE_ADMIN_SELECT,
      orderBy: { sku: 'asc' },
    });

    return filas
      .map(mapearVariante)
      .filter((fila) => !fila.tieneRegistro || fila.stockActual <= fila.stockMinimo);
  }

  async historial(idVariante: number) {
    const existe = await this.prisma.productoVariante.findUnique({
      where: { idVariante },
      select: { idVariante: true },
    });
    if (!existe) throw new NotFoundException('Variante no encontrada');

    const movimientos = await this.prisma.movimientoInventario.findMany({
      where: { idVariante },
      orderBy: { fecha: 'desc' },
      take: 100,
      select: {
        idMovimiento: true,
        tipo: true,
        cantidad: true,
        stockAnterior: true,
        stockNuevo: true,
        motivo: true,
        fecha: true,
        usuario: { select: { nombre: true, apellido: true } },
      },
    });

    return movimientos.map((movimiento) => ({
      idMovimiento: movimiento.idMovimiento,
      tipo: movimiento.tipo,
      cantidad: movimiento.cantidad,
      stockAnterior: movimiento.stockAnterior,
      stockNuevo: movimiento.stockNuevo,
      motivo: movimiento.motivo,
      usuario: NOMBRE_COMPLETO(movimiento.usuario),
      fecha: movimiento.fecha,
    }));
  }

  async actualizar(idVariante: number, idUsuario: number, dto: ActualizarStockAdminDto) {
    return this.prisma.$transaction(async (tx) => {
      const inventario = await tx.inventario.findUnique({ where: { idVariante } });
      if (!inventario) throw new NotFoundException('Inventario no encontrado');

      const stockActual = dto.stockActual ?? inventario.stockActual;
      const stockMinimo = dto.stockMinimo ?? inventario.stockMinimo;
      const stockMaximo =
        dto.stockMaximo === undefined ? inventario.stockMaximo : dto.stockMaximo;

      if (stockMinimo < 0 || stockActual < 0) {
        throw new BadRequestException('El stock no puede ser negativo');
      }
      if (stockMaximo !== null && stockMaximo < stockMinimo) {
        throw new BadRequestException('El stock máximo no puede ser menor al mínimo');
      }

      const delta = stockActual - inventario.stockActual;
      if (delta !== 0) {
        await tx.movimientoInventario.create({
          data: {
            idVariante,
            idUsuario,
            tipo: TipoMovimiento.Ajuste,
            cantidad: delta,
            stockAnterior: inventario.stockActual,
            stockNuevo: stockActual,
            motivo: dto.motivo?.trim() || 'Ajuste de stock desde Admin',
          },
        });
      }

      await tx.inventario.update({
        where: { idVariante },
        data: { stockActual, stockMinimo, stockMaximo },
      });

      return { stockActual, stockMinimo, stockMaximo };
    });
  }

  async ajustar(idVariante: number, idUsuario: number, dto: AjustarStockAdminDto) {
    return this.inventarioService.registrarMovimientoManual(idUsuario, {
      idVariante,
      tipo: TipoMovimiento.Ajuste,
      cantidad: dto.cantidad,
      motivo: dto.motivo?.trim() || 'Ajuste de stock desde Admin',
    });
  }
}
