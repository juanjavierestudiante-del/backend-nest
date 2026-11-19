import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class FallidaImagenDto {
  @ApiProperty()
  archivo!: string;

  @ApiProperty()
  error!: string;
}

export class ImagenProductoDto {
  @ApiProperty()
  idImagen!: number;

  @ApiProperty()
  idProducto!: number;

  @ApiProperty()
  url!: string;

  @ApiProperty()
  principal!: boolean;

  @ApiProperty()
  ordenImagen!: number;
}

export class ImagenVarianteDto {
  @ApiProperty()
  idImagen!: number;

  @ApiProperty()
  idVariante!: number;

  @ApiProperty()
  url!: string;

  @ApiProperty()
  principal!: boolean;

  @ApiProperty()
  ordenImagen!: number;
}

export class ResultadoSubidaMultipleProductoDto {
  @ApiProperty({ type: [ImagenProductoDto] })
  imagenes!: ImagenProductoDto[];

  @ApiProperty({ type: [FallidaImagenDto] })
  fallidas!: FallidaImagenDto[];

  @ApiProperty()
  totalExitosas!: number;

  @ApiProperty()
  totalFallidas!: number;
}

export class ResultadoSubidaMultipleVarianteDto {
  @ApiProperty({ type: [ImagenVarianteDto] })
  imagenes!: ImagenVarianteDto[];

  @ApiProperty({ type: [FallidaImagenDto] })
  fallidas!: FallidaImagenDto[];

  @ApiProperty()
  totalExitosas!: number;

  @ApiProperty()
  totalFallidas!: number;
}

export class SubirImagenBodyDto {
  @ApiPropertyOptional({ default: false })
  principal?: boolean;

  @ApiPropertyOptional({ default: 1 })
  ordenImagen?: number;
}

export class ImagenCategoriaDto {
  @ApiProperty()
  idCategoria!: number;

  @ApiPropertyOptional({ nullable: true })
  imagenUrl!: string | null;
}
