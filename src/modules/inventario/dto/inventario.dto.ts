import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { EstadoGenerico, TipoMovimiento } from '@prisma/client';
import { PaginacionMetaDto } from '../../../common/dto/paginacion.dto.js';

/** Output DTOs for the inventory endpoints (flat, no internal user data). */
export class StockItemDto {
  @ApiProperty() idVariante!: number;
  @ApiProperty() sku!: string;
  @ApiProperty({ enum: EstadoGenerico }) estadoVariante!: EstadoGenerico;
  @ApiProperty() nombreProducto!: string;
  @ApiProperty() stockActual!: number;
  @ApiProperty() stockMinimo!: number;
  @ApiPropertyOptional({ nullable: true }) stockMaximo!: number | null;
}

export class StockPaginadoDto {
  @ApiProperty({ type: [StockItemDto] }) data!: StockItemDto[];
  @ApiProperty({ type: PaginacionMetaDto }) meta!: PaginacionMetaDto;
}

export class MovimientoDto {
  @ApiProperty() idMovimiento!: number;
  @ApiProperty() idVariante!: number;
  @ApiPropertyOptional({ nullable: true }) idPedidoDetalle!: number | null;
  @ApiProperty() idUsuario!: number;
  @ApiProperty({ description: 'Full name of the user who registered the movement.' })
  nombreUsuario!: string;
  @ApiProperty({ enum: TipoMovimiento }) tipo!: TipoMovimiento;
  @ApiProperty({ description: 'Signed quantity: positive adds, negative subtracts.' })
  cantidad!: number;
  @ApiProperty() stockAnterior!: number;
  @ApiProperty() stockNuevo!: number;
  @ApiPropertyOptional({ nullable: true }) motivo!: string | null;
  @ApiProperty() fecha!: Date;
}

export class MovimientosPaginadosDto {
  @ApiProperty({ type: [MovimientoDto] }) data!: MovimientoDto[];
  @ApiProperty({ type: PaginacionMetaDto }) meta!: PaginacionMetaDto;
}
