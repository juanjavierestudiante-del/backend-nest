import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { EstadoGenerico } from '@prisma/client';

/** Output category node. The tree endpoints nest children in `subcategorias`. */
export class CategoriaDto {
  @ApiProperty() idCategoria!: number;
  @ApiPropertyOptional({ nullable: true }) idCategoriaPadre!: number | null;
  @ApiProperty() nombre!: string;
  @ApiProperty() slug!: string;
  @ApiPropertyOptional({ nullable: true }) descripcion!: string | null;
  @ApiPropertyOptional({ nullable: true }) imagenUrl!: string | null;
  @ApiProperty() orden!: number;
  @ApiProperty({ enum: EstadoGenerico }) estado!: EstadoGenerico;
  @ApiProperty({ type: () => [CategoriaDto] }) subcategorias!: CategoriaDto[];
}

export class CategoriasArbolDto {
  @ApiProperty({ type: [CategoriaDto] }) data!: CategoriaDto[];
}

export class CategoriaRespuestaDto {
  @ApiProperty({ type: CategoriaDto }) data!: CategoriaDto;
}

export class CategoriaEstadoRespuestaDto {
  @ApiProperty({ type: CategoriaDto }) data!: CategoriaDto;
  @ApiProperty({ description: 'Active descendants deactivated by the cascade.' })
  hijosInactivados!: number;
}
