import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { EstadoPedido, MetodoEntrega } from '@prisma/client';
import { PaginacionMetaDto } from '../../../common/dto/paginacion.dto.js';

/**
 * Output DTOs for order reads. Money is serialized as a string so the Decimal
 * precision from Postgres is preserved end-to-end. `PedidoDetalle` rows are
 * snapshots, so no joins to the catalog are needed.
 */
export class PedidoItemDto {
  @ApiProperty() idDetalle!: number;
  @ApiProperty() idVariante!: number;
  @ApiProperty() idPresentacion!: number;
  @ApiProperty() idListaPrecio!: number;
  @ApiProperty() cantidad!: number;
  @ApiProperty({ type: String, example: '0.6667' }) precioUnitario!: string;
  @ApiPropertyOptional({ type: String, nullable: true, example: '8.0000' })
  precioComercial?: string | null;
  @ApiPropertyOptional({ type: Number, nullable: true, example: 12 })
  unidadesReferencia?: number | null;
  @ApiProperty({ type: String, example: '1.00' }) totalLinea!: string;
  @ApiProperty() saltoUsado!: number;
  @ApiProperty() minimoUsado!: number;
  @ApiProperty() presentacionNombre!: string;
  @ApiProperty() nombreProductoSnapshot!: string;
  @ApiProperty() skuSnapshot!: string;
  @ApiPropertyOptional({ nullable: true }) nombreAtributoPrincipalSnapshot!: string | null;
  @ApiPropertyOptional({ nullable: true }) valorAtributoPrincipalSnapshot!: string | null;
}

export class PedidoResumenDto {
  @ApiProperty() idPedido!: number;
  @ApiProperty({ enum: EstadoPedido }) estado!: EstadoPedido;
  @ApiProperty({ type: String, example: '3001.00' }) total!: string;
  @ApiPropertyOptional({ enum: MetodoEntrega, nullable: true })
  metodoEntrega!: MetodoEntrega | null;
  @ApiProperty() fechaCreacion!: Date;
  @ApiProperty() fechaActualizacion!: Date;
  @ApiProperty({ type: [PedidoItemDto] }) items!: PedidoItemDto[];
}

export class PedidoDto extends PedidoResumenDto {
  @ApiProperty() idUsuario!: number;
  @ApiProperty() nombreContacto!: string;
  @ApiProperty() telefonoContacto!: string;
  @ApiPropertyOptional({ nullable: true }) direccionEntrega!: string | null;
  @ApiPropertyOptional({ nullable: true }) puntoEntregaNombre!: string | null;
  @ApiPropertyOptional({ nullable: true }) puntoEntregaReferencia!: string | null;
  @ApiPropertyOptional({ nullable: true }) deliveryZona!: string | null;
  @ApiPropertyOptional({ nullable: true }) deliveryDireccion!: string | null;
  @ApiPropertyOptional({ nullable: true }) deliveryReferencia!: string | null;
  @ApiPropertyOptional({ nullable: true }) notas!: string | null;
  @ApiPropertyOptional({ nullable: true, description: 'Solo visible para ADMIN/EMPLEADO' })
  idUsuarioConfirmo!: number | null;
  @ApiPropertyOptional({ nullable: true }) fechaConfirmacion!: Date | null;
  @ApiPropertyOptional({ nullable: true }) fechaEntrega!: Date | null;
  @ApiPropertyOptional({ nullable: true }) fechaCancelacion!: Date | null;
  @ApiPropertyOptional({ nullable: true }) motivoCancelacion!: string | null;
}

export class PedidosPaginadosDto {
  @ApiProperty({ type: [PedidoResumenDto] }) data!: PedidoResumenDto[];
  @ApiProperty({ type: PaginacionMetaDto }) meta!: PaginacionMetaDto;
}

/** Admin listing row: flat order fields plus the summarized lines. */
export class PedidoAdminResumenDto {
  @ApiProperty() idPedido!: number;
  @ApiProperty({ enum: EstadoPedido }) estado!: EstadoPedido;
  @ApiProperty({ type: String, example: '3001.00' }) total!: string;
  @ApiProperty() fechaCreacion!: Date;
  @ApiProperty() idUsuario!: number;
  @ApiProperty() nombreContacto!: string;
  @ApiProperty() telefonoContacto!: string;
  @ApiPropertyOptional({ enum: MetodoEntrega, nullable: true })
  metodoEntrega!: MetodoEntrega | null;
  @ApiProperty({ type: [PedidoItemDto] }) items!: PedidoItemDto[];
}

export class PedidosAdminPaginadosDto {
  @ApiProperty({ type: [PedidoAdminResumenDto] }) data!: PedidoAdminResumenDto[];
  @ApiProperty({ type: PaginacionMetaDto }) meta!: PaginacionMetaDto;
}
