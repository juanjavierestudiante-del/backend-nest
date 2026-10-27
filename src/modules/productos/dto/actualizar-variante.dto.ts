import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { DECIMAL_POSITIVO_10_2 } from './crear-variante.dto.js';

export class ActualizarVarianteDto {
  @ApiPropertyOptional({
    description: 'No editable. Se rechaza con 400 si se envía.',
    example: 12,
  })
  @IsOptional()
  @IsInt()
  idValor?: number;

  @ApiPropertyOptional({
    description: 'No editable. Se rechaza con 400 si se envía.',
    example: '',
  })
  @IsOptional()
  @IsString()
  sku?: string;

  @ApiPropertyOptional({
    description: 'Nueva lista de precio del producto (debe estar Activa)',
    example: 3,
  })
  @ValidateIf((_object, value) => value !== undefined)
  @IsInt()
  @Min(1)
  idListaPrecio?: number;

  @ApiPropertyOptional({
    description: 'Marca de la variante; null para quitarla',
    nullable: true,
    example: 5,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  idMarca?: number | null;

  @ApiPropertyOptional({
    description: 'Código de barras único; null o cadena vacía para quitarlo',
    nullable: true,
    maxLength: 100,
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(100)
  codigoBarras?: string | null;

  @ApiPropertyOptional({
    description: 'Peso en unidades de la tienda; null para quitarlo',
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
