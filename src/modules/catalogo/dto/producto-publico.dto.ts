import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PaginacionMetaDto } from '../../../common/dto/paginacion.dto.js';

export class ImagenProductoPublicaDto {
  @ApiProperty() idImagen!: number;
  @ApiProperty() url!: string;
  @ApiProperty() principal!: boolean;
  @ApiProperty() orden!: number;
}

export class CategoriaPublicaDto {
  @ApiProperty() idCategoria!: number;
  @ApiProperty() nombre!: string;
  @ApiProperty() slug!: string;
}

export class PresentacionPublicaDto {
  @ApiProperty() idPresentacion!: number;
  @ApiProperty() nombre!: string;
  @ApiProperty() unidadesReferencia!: number;
  @ApiProperty() salto!: number;
  @ApiProperty() minimo!: number;
  @ApiProperty() principal!: boolean;
  @ApiProperty() orden!: number;
}

export class PrecioListaPublicoDto {
  @ApiProperty() idPresentacion!: number;
  @ApiProperty({ description: 'true si la lista tiene un precio activo para la presentación.' })
  disponible!: boolean;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Precio comercial de la presentación (por paquete en PACK; por unidad en el resto).',
  })
  precioComercial!: string | null;
  @ApiPropertyOptional({ type: String, nullable: true })
  precioUnitario!: string | null;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Precio comercial de una presentación; null si no está disponible.',
  })
  precioReferencia!: string | null;
}

export class ListaPrecioPublicaDto {
  @ApiProperty() idListaPrecio!: number;
  @ApiProperty() nombre!: string;
  @ApiProperty() orden!: number;
  @ApiProperty({ description: 'true si es la lista principal del producto.' })
  esPrincipal!: boolean;
  @ApiProperty({ type: [PrecioListaPublicoDto] }) precios!: PrecioListaPublicoDto[];
}

export class ValorVariantePublicoDto {
  @ApiProperty() idValor!: number;
  @ApiProperty() valor!: string;
  @ApiPropertyOptional({ type: String, nullable: true }) visualValue!: string | null;
}

export class ImagenVariantePublicaDto {
  @ApiProperty() idImagen!: number;
  @ApiProperty() url!: string;
  @ApiProperty() principal!: boolean;
  @ApiProperty() orden!: number;
}

export class VariantePublicaDto {
  @ApiProperty() idVariante!: number;
  @ApiProperty() sku!: string;
  @ApiProperty({ description: 'Lista de precios a la que pertenece la variante.' })
  idListaPrecio!: number;
  @ApiPropertyOptional({
    type: ValorVariantePublicoDto,
    nullable: true,
    description: 'null en la variante única de un producto sin atributo principal.',
  })
  valor!: ValorVariantePublicoDto | null;
  @ApiProperty({ description: 'Unidades físicas disponibles.' }) stockActual!: number;
  @ApiProperty({ type: [ImagenVariantePublicaDto] })
  imagenes!: ImagenVariantePublicaDto[];
}

export class ProductoPublicoListadoDto {
  @ApiProperty() idProducto!: number;
  @ApiProperty() nombre!: string;
  @ApiProperty() slug!: string;
  @ApiPropertyOptional({ nullable: true }) descripcionCorta!: string | null;
  @ApiProperty() destacado!: boolean;
  @ApiPropertyOptional({ type: String, nullable: true }) rating!: string | null;
  @ApiProperty({ type: CategoriaPublicaDto }) categoria!: CategoriaPublicaDto;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Menor precio unitario de referencia activo de la lista principal.',
  })
  precioUnitarioDesde!: string | null;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Menor importe mínimo de compra activo de la lista principal (precio del paquete en PACK o total mínimo en TIER/UNIT).',
  })
  precioComercialDesde!: string | null;
  @ApiProperty({ type: [PresentacionPublicaDto] }) presentaciones!: PresentacionPublicaDto[];
  @ApiProperty({ type: [ImagenProductoPublicaDto] }) imagenes!: ImagenProductoPublicaDto[];
}

export class ProductoPublicoDetalleDto extends ProductoPublicoListadoDto {
  @ApiPropertyOptional({ nullable: true }) descripcion!: string | null;
  @ApiProperty({ type: [VariantePublicaDto] }) variantes!: VariantePublicaDto[];
  @ApiProperty({ type: [ListaPrecioPublicaDto] }) listasPrecio!: ListaPrecioPublicaDto[];
}

export class ProductosPublicosPaginadosDto {
  @ApiProperty({ type: [ProductoPublicoListadoDto] })
  data!: ProductoPublicoListadoDto[];
  @ApiProperty({ type: PaginacionMetaDto }) meta!: PaginacionMetaDto;
}

export class ProductoPublicoRespuestaDto {
  @ApiProperty({ type: ProductoPublicoDetalleDto }) data!: ProductoPublicoDetalleDto;
}
