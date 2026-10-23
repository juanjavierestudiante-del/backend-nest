import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { EstadoGenerico, TipoPuntoEntrega } from '@prisma/client';
import { PaginacionMetaDto } from '../../../common/dto/paginacion.dto.js';

export class PuntoEntregaDto {
  @ApiProperty() idPuntoEntrega!: number;
  @ApiProperty() nombre!: string;
  @ApiPropertyOptional({ nullable: true }) descripcion!: string | null;
  @ApiPropertyOptional({ nullable: true }) referencia!: string | null;
  @ApiProperty({ enum: EstadoGenerico }) estado!: EstadoGenerico;
  @ApiProperty() orden!: number;
  @ApiProperty({ enum: TipoPuntoEntrega }) tipo!: TipoPuntoEntrega;
  @ApiProperty() fechaCreacion!: Date;
  @ApiProperty() fechaActualizacion!: Date;
}

export class PuntosEntregaPaginadosDto {
  @ApiProperty({ type: [PuntoEntregaDto] }) data!: PuntoEntregaDto[];
  @ApiProperty({ type: PaginacionMetaDto }) meta!: PaginacionMetaDto;
}

export class PuntoEntregaRespuestaDto {
  @ApiProperty({ type: PuntoEntregaDto }) data!: PuntoEntregaDto;
}
