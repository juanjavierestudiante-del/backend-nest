import { ApiProperty } from '@nestjs/swagger';
import { EstadoPedido } from '@prisma/client';

export class RangoEstadisticasDto {
  @ApiProperty() desde!: string;
  @ApiProperty() hasta!: string;
}

export class ResumenVentasDto {
  @ApiProperty() totalPedidos!: number;
  @ApiProperty() pedidosValidos!: number;
  @ApiProperty() pedidosCancelados!: number;
  @ApiProperty() ventasTotales!: number;
  @ApiProperty() ticketPromedio!: number;
}

export class PuntoSerieVentasDto {
  @ApiProperty({ example: '2026-12-01' }) fecha!: string;
  @ApiProperty() pedidos!: number;
  @ApiProperty() total!: number;
}

export class VentasPorEstadoDto {
  @ApiProperty({ enum: EstadoPedido }) estado!: EstadoPedido;
  @ApiProperty() pedidos!: number;
  @ApiProperty() total!: number;
}

export class EstadisticasVentasDto {
  @ApiProperty({ type: RangoEstadisticasDto }) rango!: RangoEstadisticasDto;
  @ApiProperty({ type: ResumenVentasDto }) resumen!: ResumenVentasDto;
  @ApiProperty({ type: [PuntoSerieVentasDto] }) serie!: PuntoSerieVentasDto[];
  @ApiProperty({ type: [VentasPorEstadoDto] }) porEstado!: VentasPorEstadoDto[];
}
