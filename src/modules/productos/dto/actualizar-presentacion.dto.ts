import { ApiPropertyOptional } from '@nestjs/swagger';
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
import { DECIMAL_POSITIVO_12_4 } from './crear-presentacion.dto.js';

export class ActualizarPresentacionDto {
  @ApiPropertyOptional({ description: 'Nuevo nombre de la presentación', example: 'Caja x 200' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  nombre?: string;

  @ApiPropertyOptional({ description: 'Unidades físicas que representa', example: 200 })
  @IsOptional()
  @IsInt()
  @Min(1)
  unidadesReferencia?: number;

  @ApiPropertyOptional({ description: 'Salto de compra en unidades físicas', example: 10 })
  @IsOptional()
  @IsInt()
  @Min(1)
  salto?: number;

  @ApiPropertyOptional({ description: 'Mínimo de compra en unidades físicas', example: 20 })
  @IsOptional()
  @IsInt()
  @Min(1)
  minimo?: number;

  @ApiPropertyOptional({ description: 'Marca la presentación como principal del producto' })
  @IsOptional()
  @IsBoolean()
  principal?: boolean;

  @ApiPropertyOptional({ description: 'Orden de presentación' })
  @IsOptional()
  @IsInt()
  @Min(0)
  orden?: number;

  @ApiPropertyOptional({
    description: 'Nuevo precio comercial de la presentación (string, hasta 4 decimales)',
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
    description: 'Compatibilidad: nuevo precio por unidad física en la lista principal (string, hasta 4 decimales)',
    example: '9.9900',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Matches(DECIMAL_POSITIVO_12_4, {
    message: 'precioPrincipal debe ser un decimal positivo con hasta 8 enteros y 4 decimales.',
  })
  precioPrincipal?: string;
}
