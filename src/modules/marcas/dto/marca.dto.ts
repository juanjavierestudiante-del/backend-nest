import { ApiProperty } from '@nestjs/swagger';
import { EstadoGenerico } from '@prisma/client';
import { PaginacionMetaDto } from '../../../common/dto/paginacion.dto.js';

export class MarcaDto {
  @ApiProperty() idMarca!: number;
  @ApiProperty() nombre!: string;
  @ApiProperty({ enum: EstadoGenerico }) estado!: EstadoGenerico;
}

export class MarcasPaginadasDto {
  @ApiProperty({ type: [MarcaDto] }) data!: MarcaDto[];
  @ApiProperty({ type: PaginacionMetaDto }) meta!: PaginacionMetaDto;
}

export class MarcaRespuestaDto {
  @ApiProperty({ type: MarcaDto }) data!: MarcaDto;
}
