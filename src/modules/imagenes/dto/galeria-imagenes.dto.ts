import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { EstadoGenerico, EstadoProducto } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import { ListarAdminQueryDto } from '../../../common/dto/listar-admin.dto.js';
import { PaginacionMetaDto } from '../../../common/dto/paginacion.dto.js';
import { ImagenProductoDto, ImagenVarianteDto } from './imagenes.dto.js';

export enum FiltroGaleriaImagenes {
  TODOS = 'todos',
  FALTANTES = 'faltantes',
  PRODUCTO_SIN_IMAGEN = 'producto-sin-imagen',
  VARIANTES_SIN_IMAGEN = 'variantes-sin-imagen',
  COMPLETOS = 'completos',
}

export class ListarGaleriaImagenesDto extends ListarAdminQueryDto {
  @ApiPropertyOptional({ description: 'Filtrar por ID de categoría' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  idCategoria?: number;

  @ApiPropertyOptional({ description: 'Filtrar por estado del producto', enum: EstadoProducto })
  @IsOptional()
  @IsEnum(EstadoProducto)
  estado?: EstadoProducto;

  @ApiPropertyOptional({ description: 'Búsqueda por nombre, slug o SKU', maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  busqueda?: string;

  @ApiPropertyOptional({
    description: 'Filtro rápido de cobertura de imágenes',
    enum: FiltroGaleriaImagenes,
    default: FiltroGaleriaImagenes.TODOS,
  })
  @IsOptional()
  @IsEnum(FiltroGaleriaImagenes)
  filtro: FiltroGaleriaImagenes = FiltroGaleriaImagenes.TODOS;
}

export class GaleriaCategoriaDto {
  @ApiProperty() idCategoria!: number;
  @ApiProperty() nombre!: string;
  @ApiProperty() slug!: string;
}

export class GaleriaVarianteDto {
  @ApiProperty() idVariante!: number;
  @ApiProperty() sku!: string;
  @ApiPropertyOptional({ nullable: true }) valor!: string | null;
  @ApiPropertyOptional({ nullable: true }) visualValue!: string | null;
  @ApiProperty({ enum: EstadoGenerico }) estado!: EstadoGenerico;
  @ApiProperty({ type: [ImagenVarianteDto] }) imagenes!: ImagenVarianteDto[];
}

export class GaleriaProductoDto {
  @ApiProperty() idProducto!: number;
  @ApiProperty() nombre!: string;
  @ApiProperty() slug!: string;
  @ApiProperty({ enum: EstadoProducto }) estado!: EstadoProducto;
  @ApiProperty({ type: GaleriaCategoriaDto }) categoria!: GaleriaCategoriaDto;
  @ApiProperty({ type: [ImagenProductoDto] }) imagenes!: ImagenProductoDto[];
  @ApiProperty({ type: [GaleriaVarianteDto] }) variantes!: GaleriaVarianteDto[];
}

export class GaleriaImagenesResumenDto {
  @ApiProperty() productosTotal!: number;
  @ApiProperty() productosConImagen!: number;
  @ApiProperty() productosSinImagen!: number;
  @ApiProperty() variantesTotal!: number;
  @ApiProperty() variantesConImagen!: number;
  @ApiProperty() variantesSinImagen!: number;
}

export class GaleriaImagenesRespuestaDto {
  @ApiProperty({ type: [GaleriaProductoDto] }) data!: GaleriaProductoDto[];
  @ApiProperty({ type: PaginacionMetaDto }) meta!: PaginacionMetaDto;
  @ApiProperty({ type: GaleriaImagenesResumenDto }) resumen!: GaleriaImagenesResumenDto;
}
