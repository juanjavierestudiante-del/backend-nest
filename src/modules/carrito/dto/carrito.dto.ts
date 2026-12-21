import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CarritoImagenDto {
  @ApiProperty() idImagen!: number;
  @ApiProperty() url!: string;
}

export class CarritoProductoDto {
  @ApiProperty() idProducto!: number;
  @ApiProperty() nombre!: string;
  @ApiProperty() slug!: string;
  @ApiPropertyOptional({ type: CarritoImagenDto, nullable: true })
  imagenPrincipal!: CarritoImagenDto | null;
}

export class CarritoColorDto {
  @ApiProperty() idValor!: number;
  @ApiProperty() valor!: string;
  @ApiPropertyOptional({ type: String, nullable: true })
  visualValue!: string | null;
}

export class CarritoVarianteDto {
  @ApiProperty() idVariante!: number;
  @ApiProperty() sku!: string;
  @ApiPropertyOptional({ type: CarritoColorDto, nullable: true })
  color!: CarritoColorDto | null;
}

export class CarritoPresentacionDto {
  @ApiProperty() idPresentacion!: number;
  @ApiProperty() nombre!: string;
  @ApiProperty() unidadesReferencia!: number;
  @ApiProperty() salto!: number;
  @ApiProperty() minimo!: number;
}

/**
 * One cart line. `disponible` reflects catalog validity (states, price and
 * quantity); `stockSuficiente` is independent because the cart does not reserve
 * stock. Invalid lines are returned flagged, never deleted automatically.
 */
export class CarritoItemDto {
  @ApiProperty() idDetalle!: number;
  @ApiProperty() cantidad!: number;
  @ApiPropertyOptional({ type: String, nullable: true, example: '0.6667' })
  precioUnitario!: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, example: '8.0000' })
  precioComercial!: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, example: '30.00' })
  totalLinea!: string | null;
  @ApiProperty() stockActual!: number;
  @ApiProperty() disponible!: boolean;
  @ApiProperty() stockSuficiente!: boolean;
  @ApiPropertyOptional({ type: String, nullable: true })
  motivo!: string | null;
  @ApiProperty({ type: CarritoProductoDto })
  producto!: CarritoProductoDto;
  @ApiProperty({ type: CarritoVarianteDto })
  variante!: CarritoVarianteDto;
  @ApiProperty({ type: CarritoPresentacionDto })
  presentacion!: CarritoPresentacionDto;
}

export class CarritoDto {
  @ApiPropertyOptional({ nullable: true })
  idCarrito!: number | null;
  @ApiPropertyOptional({ type: Date, nullable: true })
  fechaCreacion!: Date | null;
  @ApiProperty({ type: [CarritoItemDto] })
  items!: CarritoItemDto[];
  @ApiProperty({ type: String, example: '30.00' })
  total!: string;
  @ApiProperty() lineas!: number;
  @ApiProperty() unidades!: number;
}

export class CarritoCountDto {
  @ApiProperty({ description: 'Number of lines, including unavailable ones.' })
  count!: number;
  @ApiProperty({ description: 'Sum of physical units in the cart.' })
  unidades!: number;
}
