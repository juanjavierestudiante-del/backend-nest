import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, TipoMovimiento, type Inventario } from '@prisma/client';
import { PaginacionDto } from '../../common/dto/paginacion.dto.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  MovimientoDto,
  MovimientosPaginadosDto,
  StockItemDto,
  StockPaginadoDto,
} from '../inventario/dto/inventario.dto.js';
import { ListarMovimientosDto } from '../inventario/dto/listar-movimientos.dto.js';
import type { ActualizarStockAdminDto } from '../inventario/dto/inventario-admin.dto.js';
import { MovimientoManualDto } from './dto/movimiento-manual.dto.js';

const TIPOS_MANUALES: TipoMovimiento[] = [
  TipoMovimiento.IngresoInicial,
  TipoMovimiento.Compra,
  TipoMovimiento.Merma,
  TipoMovimiento.Ajuste,
  TipoMovimiento.Conteo,
];

const REQUIEREN_MOTIVO: TipoMovimiento[] = [
  TipoMovimiento.Merma,
  TipoMovimiento.Ajuste,
  TipoMovimiento.Conteo,
];

const DEFAULT_TX_TIMEOUT_MS = 15_000;
const DEFAULT_TX_MAX_WAIT_MS = 10_000;

const STOCK_SELECT = {
  idVariante: true,
  stockActual: true,
  stockMinimo: true,
  stockMaximo: true,
  variante: {
    select: {
      sku: true,
      estado: true,
      producto: { select: { nombre: true } },
    },
  },
} satisfies Prisma.InventarioSelect;

type StockRow = Prisma.InventarioGetPayload<{ select: typeof STOCK_SELECT }>;

const MOVIMIENTO_SELECT = {
  idMovimiento: true,
  idVariante: true,
  idPedidoDetalle: true,
  idUsuario: true,
  tipo: true,
  cantidad: true,
  stockAnterior: true,
  stockNuevo: true,
  motivo: true,
  fecha: true,
  usuario: { select: { nombre: true, apellido: true } },
} satisfies Prisma.MovimientoInventarioSelect;

type MovimientoRow = Prisma.MovimientoInventarioGetPayload<{ select: typeof MOVIMIENTO_SELECT }>;

export type FijarStockInput = ActualizarStockAdminDto & { idVariante: number };

export interface StockFijadoDto {
  idVariante: number;
  stockActual: number;
  stockMinimo: number;
  stockMaximo: number | null;
}

function mapearStock(fila: StockRow): StockItemDto {
  return {
    idVariante: fila.idVariante,
    sku: fila.variante.sku,
    estadoVariante: fila.variante.estado,
    nombreProducto: fila.variante.producto.nombre,
    stockActual: fila.stockActual,
    stockMinimo: fila.stockMinimo,
    stockMaximo: fila.stockMaximo,
  };
}

function mapearMovimiento(fila: MovimientoRow): MovimientoDto {
  const nombreUsuario = [fila.usuario.nombre, fila.usuario.apellido]
    .filter((parte): parte is string => Boolean(parte))
    .join(' ');

  return {
    idMovimiento: fila.idMovimiento,
    idVariante: fila.idVariante,
    idPedidoDetalle: fila.idPedidoDetalle,
    idUsuario: fila.idUsuario,
    nombreUsuario,
    tipo: fila.tipo,
    cantidad: fila.cantidad,
    stockAnterior: fila.stockAnterior,
    stockNuevo: fila.stockNuevo,
    motivo: fila.motivo,
    fecha: fila.fecha,
  };
}

@Injectable()
export class InventarioService {
  private readonly txTimeoutMs: number;
  private readonly txMaxWaitMs: number;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    this.txTimeoutMs = Number(
      config.get<string>('PRISMA_TX_TIMEOUT_MS', String(DEFAULT_TX_TIMEOUT_MS)),
    );
    this.txMaxWaitMs = Number(
      config.get<string>('PRISMA_TX_MAX_WAIT_MS', String(DEFAULT_TX_MAX_WAIT_MS)),
    );
  }

  /**
   * Registers a manual inventory movement and updates the cached stock. Venta
   * and ReversionCancelacion are exclusive to the order flow and are rejected
   * here. Rules 8 (motivo) and 22 (inactive variant) are also enforced in SQL.
   *
   * The inventory row is locked with SELECT ... FOR UPDATE before reading the
   * stock, so two concurrent movements cannot lose an update.
   */
  async registrarMovimientoManual(
    idUsuario: number,
    dto: MovimientoManualDto,
  ): Promise<MovimientoDto> {
    if (!TIPOS_MANUALES.includes(dto.tipo)) {
      throw new BadRequestException(
        `El tipo ${dto.tipo} solo se registra al confirmar o cancelar un pedido.`,
      );
    }
    if (REQUIEREN_MOTIVO.includes(dto.tipo) && (!dto.motivo || dto.motivo.trim() === '')) {
      throw new BadRequestException(`El movimiento ${dto.tipo} requiere un motivo.`);
    }
    if (dto.cantidad === 0) {
      throw new BadRequestException('La cantidad no puede ser cero.');
    }

    return this.prisma.$transaction(
      async (tx) => {
        const inventario = await this.bloquearInventario(
          tx,
          dto.idVariante,
          new BadRequestException(`La variante ${dto.idVariante} no tiene inventario.`),
        );

        const nuevo = inventario.stockActual + dto.cantidad;
        if (nuevo < 0) {
          throw new BadRequestException(
            `El movimiento dejaría el stock en negativo (actual ${inventario.stockActual}, ` +
              `movimiento ${dto.cantidad}).`,
          );
        }

        const movimiento = await this.aplicarCambioInventario(tx, {
          idVariante: dto.idVariante,
          idUsuario,
          tipo: dto.tipo,
          cantidad: dto.cantidad,
          stockAnterior: inventario.stockActual,
          stockNuevo: nuevo,
          motivo: dto.motivo ?? null,
          crearMovimiento: true,
        });
        if (!movimiento) {
          throw new Error('No se pudo registrar el movimiento de inventario.');
        }
        return movimiento;
      },
      { timeout: this.txTimeoutMs, maxWait: this.txMaxWaitMs },
    );
  }

  /**
   * Sets absolute stock and limits. The inventory row is locked first, so a
   * concurrent sale or manual movement cannot be overwritten by a stale read.
   */
  async fijarStock(idUsuario: number, dto: FijarStockInput): Promise<StockFijadoDto> {
    return this.prisma.$transaction(
      async (tx) => {
        const inventario = await this.bloquearInventario(
          tx,
          dto.idVariante,
          new NotFoundException(`La variante ${dto.idVariante} no tiene inventario.`),
        );

        const stockActual = dto.stockActual ?? inventario.stockActual;
        const stockMinimo = dto.stockMinimo ?? inventario.stockMinimo;
        const stockMaximo =
          dto.stockMaximo === undefined ? inventario.stockMaximo : dto.stockMaximo;

        if (stockActual < 0 || stockMinimo < 0 || (stockMaximo !== null && stockMaximo < 0)) {
          throw new BadRequestException('El stock no puede ser negativo.');
        }
        if (stockMaximo !== null && stockMaximo < stockMinimo) {
          throw new BadRequestException('El stock máximo no puede ser menor al mínimo.');
        }

        const delta = stockActual - inventario.stockActual;

        await this.aplicarCambioInventario(tx, {
          idVariante: dto.idVariante,
          idUsuario,
          tipo: TipoMovimiento.Ajuste,
          cantidad: delta,
          stockAnterior: inventario.stockActual,
          stockNuevo: stockActual,
          motivo: dto.motivo?.trim() || 'Ajuste de stock desde Admin',
          stockMinimo,
          stockMaximo,
          crearMovimiento: delta !== 0,
        });

        return { idVariante: dto.idVariante, stockActual, stockMinimo, stockMaximo };
      },
      { timeout: this.txTimeoutMs, maxWait: this.txMaxWaitMs },
    );
  }

  /**
   * Locks an existing inventory row. Missing rows are not created: the caller
   * decides whether that is a 400 (legacy) or 404 (admin contract).
   */
  private async bloquearInventario(
    tx: Prisma.TransactionClient,
    idVariante: number,
    error: Error,
  ): Promise<Inventario> {
    const locked = await tx.$queryRaw<{ id_variante: number }[]>(Prisma.sql`
      SELECT id_variante FROM inventario
      WHERE id_variante = ${idVariante}
      FOR UPDATE
    `);
    if (locked.length === 0) {
      throw error;
    }
    return tx.inventario.findUniqueOrThrow({ where: { idVariante } });
  }

  /**
   * Single write path for inventory changes: optional movement row plus the
   * inventory update, always inside the caller's transaction.
   */
  private async aplicarCambioInventario(
    tx: Prisma.TransactionClient,
    params: {
      idVariante: number;
      idUsuario: number;
      tipo: TipoMovimiento;
      cantidad: number;
      stockAnterior: number;
      stockNuevo: number;
      motivo?: string | null;
      stockMinimo?: number;
      stockMaximo?: number | null;
      crearMovimiento: boolean;
    },
  ): Promise<MovimientoDto | null> {
    let movimiento: MovimientoDto | null = null;

    if (params.crearMovimiento) {
      const creado = await tx.movimientoInventario.create({
        data: {
          idVariante: params.idVariante,
          idUsuario: params.idUsuario,
          tipo: params.tipo,
          cantidad: params.cantidad,
          stockAnterior: params.stockAnterior,
          stockNuevo: params.stockNuevo,
          motivo: params.motivo ?? null,
        },
      });

      const fila = await tx.movimientoInventario.findUniqueOrThrow({
        where: { idMovimiento: creado.idMovimiento },
        select: MOVIMIENTO_SELECT,
      });
      movimiento = mapearMovimiento(fila);
    }

    await tx.inventario.update({
      where: { idVariante: params.idVariante },
      data: {
        stockActual: params.stockNuevo,
        ...(params.stockMinimo !== undefined ? { stockMinimo: params.stockMinimo } : {}),
        ...(params.stockMaximo !== undefined ? { stockMaximo: params.stockMaximo } : {}),
      },
    });

    return movimiento;
  }

  /** Paginated stock snapshot, one row per variant (flat, newest catalog data). */
  async listarStock(paginacion: PaginacionDto): Promise<StockPaginadoDto> {
    const { page, limit } = paginacion;
    const [total, filas] = await Promise.all([
      this.prisma.inventario.count(),
      this.prisma.inventario.findMany({
        orderBy: { idVariante: 'asc' },
        skip: (page - 1) * limit,
        take: limit,
        select: STOCK_SELECT,
      }),
    ]);

    return { data: filas.map(mapearStock), meta: { page, limit, total } };
  }

  /** Stock for one variant. Missing inventory rows are 404. */
  async obtenerStock(idVariante: number): Promise<StockItemDto> {
    const fila = await this.prisma.inventario.findUnique({
      where: { idVariante },
      select: STOCK_SELECT,
    });
    if (!fila) {
      throw new NotFoundException(`No hay inventario para la variante ${idVariante}.`);
    }
    return mapearStock(fila);
  }

  /** Paginated movement history, newest first, with optional filters. */
  async listarMovimientos(filtro: ListarMovimientosDto): Promise<MovimientosPaginadosDto> {
    const { page, limit, idVariante, tipo, desde, hasta } = filtro;
    const where: Prisma.MovimientoInventarioWhereInput = {
      ...(idVariante !== undefined ? { idVariante } : {}),
      ...(tipo ? { tipo } : {}),
      ...(desde || hasta
        ? {
            fecha: {
              ...(desde ? { gte: desde } : {}),
              ...(hasta ? { lte: hasta } : {}),
            },
          }
        : {}),
    };

    const [total, filas] = await Promise.all([
      this.prisma.movimientoInventario.count({ where }),
      this.prisma.movimientoInventario.findMany({
        where,
        orderBy: { fecha: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        select: MOVIMIENTO_SELECT,
      }),
    ]);

    return { data: filas.map(mapearMovimiento), meta: { page, limit, total } };
  }
}
