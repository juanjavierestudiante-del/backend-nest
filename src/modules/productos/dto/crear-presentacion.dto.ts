import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

/**
 * Decimal(12,4) values arrive as strings so no precision is lost in JSON.
 * Unlike DECIMAL_12_4 this pattern only accepts positive magnitudes; the
 * service still rejects zero because "0.0000" matches the pattern.
 */
export const DECIMAL_POSITIVO_12_4 = /^\d{1,8}(\.\d{1,4})?$/;

export class CrearPresentacionDto {
  @ApiProperty({ description: 'Nombre de la presentación', example: 'Bolsa x 100' })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  nombre!: string;

  @ApiProperty({ description: 'Unidades físicas que representa', example: 100 })
  @IsInt()
  @Min(1)
  unidadesReferencia!: number;

  @ApiProperty({ description: 'Salto de compra en unidades físicas', example: 10 })
  @IsInt()
  @Min(1)
  salto!: number;

  @ApiProperty({ description: 'Mínimo de compra en unidades físicas', example: 20 })
  @IsInt()
  @Min(1)
  minimo!: number;

  @ApiPropertyOptional({
    description: 'Marca la presentación como principal del producto',
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  principal?: boolean;

  @ApiPropertyOptional({ description: 'Orden de presentación', default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  orden?: number;

  @ApiPropertyOptional({
    description: 'Precio comercial de la presentación (por paquete en PACK; por unidad en el resto)',
    example: '8.0000',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Matches(DECIMAL_POSITIVO_12_4, {
    message: 'precioComercial debe ser un decimal positivo con hasta 8 enteros y 4 decimales.',
  })
  precioComercial?: string;

  @ApiPropertyOptional({
    description: 'Compatibilidad: precio por unidad física en la lista principal (string, hasta 4 decimales)',
    example: '12.5000',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Matches(DECIMAL_POSITIVO_12_4, {
    message: 'precioPrincipal debe ser un decimal positivo con hasta 8 enteros y 4 decimales.',
  })
  precioPrincipal?: string;
}
