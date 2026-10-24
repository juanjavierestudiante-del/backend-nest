import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { EstadoGenerico, TipoAtributo, TipoVisualizacionAtributo } from '@prisma/client';

export class AtributoDeProductoDto {
  @ApiProperty() idAtributo!: number;
  @ApiProperty() nombre!: string;
  @ApiProperty({ enum: TipoAtributo }) tipo!: TipoAtributo;
  @ApiPropertyOptional({ nullable: true }) unidad!: string | null;
  @ApiProperty({ enum: TipoVisualizacionAtributo })
  tipoVisualizacion!: TipoVisualizacionAtributo;
}

export class ProductoAtributoDto {
  @ApiProperty() idProducto!: number;
  @ApiProperty() idAtributo!: number;
  @ApiPropertyOptional({ nullable: true }) valorTexto!: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, example: '12.5000' })
  valorNumero!: string | null;
  @ApiPropertyOptional({ nullable: true }) valorBooleano!: boolean | null;
  @ApiProperty() orden!: number;
  @ApiProperty({ enum: EstadoGenerico }) estado!: EstadoGenerico;
  @ApiProperty({ type: AtributoDeProductoDto }) atributo!: AtributoDeProductoDto;
}

export class ProductoAtributoRespuestaDto {
  @ApiProperty({ type: ProductoAtributoDto }) data!: ProductoAtributoDto;
}

export class ProductosAtributosRespuestaDto {
  @ApiProperty({ type: [ProductoAtributoDto] }) data!: ProductoAtributoDto[];
}
