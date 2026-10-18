import { BadRequestException, Injectable } from '@nestjs/common';
import { TipoMovimiento } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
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

@Injectable()
export class InventarioService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Registers a manual inventory movement and updates the cached stock. Venta
   * and ReversionCancelacion are exclusive to the order flow and are rejected
   * here. Rules 8 (motivo) and 22 (inactive variant) are also enforced in SQL.
   */
  async registrarMovimientoManual(idUsuario: number, dto: MovimientoManualDto) {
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

    return this.prisma.$transaction(async (tx) => {
      const inventario = await tx.inventario.findUnique({
        where: { idVariante: dto.idVariante },
      });
      if (!inventario) {
        throw new BadRequestException(`La variante ${dto.idVariante} no tiene inventario.`);
      }

      const nuevo = inventario.stockActual + dto.cantidad;
      if (nuevo < 0) {
        throw new BadRequestException(
          `El movimiento dejaría el stock en negativo (actual ${inventario.stockActual}, ` +
            `movimiento ${dto.cantidad}).`,
        );
      }

      const movimiento = await tx.movimientoInventario.create({
        data: {
          idVariante: dto.idVariante,
          idUsuario,
          tipo: dto.tipo,
          cantidad: dto.cantidad,
          stockAnterior: inventario.stockActual,
          stockNuevo: nuevo,
          motivo: dto.motivo ?? null,
        },
      });

      await tx.inventario.update({
        where: { idVariante: dto.idVariante },
        data: { stockActual: nuevo },
      });

      return movimiento;
    });
  }
}
