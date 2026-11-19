import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { EstadoProducto, TipoAtributo, TipoVisualizacionAtributo } from '@prisma/client';
import { PaginacionMetaDto } from '../../../common/dto/paginacion.dto.js';
import { ImagenProductoDto } from '../../imagenes/dto/imagenes.dto.js';

export class CategoriaResumenDto {
  @ApiProperty() idCategoria!: number;
  @ApiProperty() nombre!: string;
  @ApiProperty() slug!: string;
}

export class AtributoResumenDto {
  @ApiProperty() idAtributo!: number;
  @ApiProperty() nombre!: string;
  @ApiProperty({ enum: TipoAtributo }) tipo!: TipoAtributo;
  @ApiProperty({ enum: TipoVisualizacionAtributo }) tipoVisualizacion!: TipoVisualizacionAtributo;
}

export class ProductoAdminDto {
  @ApiProperty() idProducto!: number;
  @ApiProperty() idCategoria!: number;
  @ApiPropertyOptional({ nullable: true }) idAtributoPrincipal!: number | null;
  @ApiPropertyOptional({ nullable: true }) idListaPrincipal!: number | null;
  @ApiProperty() nombre!: string;
  @ApiProperty() slug!: string;
  @ApiPropertyOptional({ nullable: true }) descripcionCorta!: string | null;
  @ApiPropertyOptional({ nullable: true }) descripcion!: string | null;
  @ApiProperty() destacado!: boolean;
  @ApiPropertyOptional({ type: String, nullable: true }) rating!: string | null;
  @ApiPropertyOptional({ nullable: true }) metaTitulo!: string | null;
  @ApiPropertyOptional({ nullable: true }) metaDescripcion!: string | null;
  @ApiProperty({ enum: EstadoProducto }) estado!: EstadoProducto;
  @ApiPropertyOptional({ nullable: true }) motivoDesactivacion!: string | null;
  @ApiPropertyOptional({ nullable: true }) idUsuarioDesactivo!: number | null;
  @ApiPropertyOptional({ nullable: true }) fechaDesactivacion!: Date | null;
  @ApiProperty() fechaRegistro!: Date;
  @ApiProperty() fechaActualizacion!: Date;
  @ApiPropertyOptional({ nullable: true }) fechaPublicacion!: Date | null;
  @ApiPropertyOptional({ type: CategoriaResumenDto }) categoria?: CategoriaResumenDto;
  @ApiPropertyOptional({ type: AtributoResumenDto, nullable: true })
  atributoPrincipal?: AtributoResumenDto | null;
  @ApiProperty({ type: [ImagenProductoDto] })
  imagenes!: ImagenProductoDto[];
}

export class ProductoAdminListadoDto {
  @ApiProperty({ type: [ProductoAdminDto] }) data!: ProductoAdminDto[];
  @ApiProperty({ type: PaginacionMetaDto }) meta!: PaginacionMetaDto;
}
