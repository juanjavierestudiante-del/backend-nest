import { ApiProperty } from '@nestjs/swagger';
import {
  EstadoGenerico,
  TipoAtributo,
  TipoVisualizacionAtributo,
} from '@prisma/client';
import { PaginacionMetaDto } from '../../../common/dto/paginacion.dto.js';

export class AtributoDto {
  @ApiProperty() idAtributo!: number;
  @ApiProperty() nombre!: string;
  @ApiProperty({ enum: TipoAtributo }) tipo!: TipoAtributo;
  @ApiProperty({ nullable: true, type: String }) unidad!: string | null;
  @ApiProperty({ enum: TipoVisualizacionAtributo })
  tipoVisualizacion!: TipoVisualizacionAtributo;
  @ApiProperty({ enum: EstadoGenerico }) estado!: EstadoGenerico;
}

export class AtributosPaginadosDto {
  @ApiProperty({ type: [AtributoDto] }) data!: AtributoDto[];
  @ApiProperty({ type: PaginacionMetaDto }) meta!: PaginacionMetaDto;
}

export class AtributoRespuestaDto {
  @ApiProperty({ type: AtributoDto }) data!: AtributoDto;
}

export class ValorAtributoDto {
  @ApiProperty() idValor!: number;
  @ApiProperty() idAtributo!: number;
  @ApiProperty() valor!: string;
  @ApiProperty({ nullable: true, type: String }) visualValue!: string | null;
  @ApiProperty({ enum: EstadoGenerico }) estado!: EstadoGenerico;
}

export class ValoresAtributoPaginadosDto {
  @ApiProperty({ type: [ValorAtributoDto] }) data!: ValorAtributoDto[];
  @ApiProperty({ type: PaginacionMetaDto }) meta!: PaginacionMetaDto;
}

export class ValorAtributoRespuestaDto {
  @ApiProperty({ type: ValorAtributoDto }) data!: ValorAtributoDto;
}
