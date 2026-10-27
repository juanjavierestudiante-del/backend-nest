import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  Equals,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

/** Decimal(10,2) values arrive as strings so no precision is lost in JSON. */
export const DECIMAL_POSITIVO_10_2 = /^\d{1,8}(\.\d{1,2})?$/;

export class CrearVarianteDto {
  @ApiPropertyOptional({
    description:
      'Valor del atributo principal. Obligatorio si el producto tiene atributo principal.',
    example: 12,
  })
  @ValidateIf((_object, value) => value !== undefined)
  @IsInt()
  @Min(1)
  idValor?: number;

  @ApiPropertyOptional({
    description: 'Lista de precio del producto. Por defecto, la lista principal.',
    example: 3,
  })
  @ValidateIf((_object, value) => value !== undefined)
  @IsInt()
  @Min(1)
  idListaPrecio?: number;

  @ApiPropertyOptional({ description: 'Marca de la variante', nullable: true, example: 5 })
  @IsOptional()
  @IsInt()
  @Min(1)
  idMarca?: number | null;

  @ApiPropertyOptional({
    description: 'Debe enviarse vacío: el SKU lo genera la base de datos.',
    example: '',
  })
  @IsOptional()
  @IsString()
  @Equals('', { message: 'sku debe enviarse vacío; el SKU lo genera el sistema.' })
  sku?: string;

  @ApiPropertyOptional({
    description: 'Código de barras único',
    nullable: true,
    maxLength: 100,
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(100)
  codigoBarras?: string | null;

  @ApiPropertyOptional({
    description: 'Peso en unidades de la tienda (string, hasta 2 decimales)',
    nullable: true,
    example: '1.25',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Matches(DECIMAL_POSITIVO_10_2, {
    message: 'peso debe ser un decimal positivo con hasta 8 enteros y 2 decimales.',
  })
  peso?: string | null;
}
