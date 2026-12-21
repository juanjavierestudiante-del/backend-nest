import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { EstadoGenerico } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsEnum, IsOptional, IsString, Matches } from 'class-validator';
import { DECIMAL_POSITIVO_12_4 } from './crear-presentacion.dto.js';

/**
 * Body for PATCH /:id/estado. It adds an optional principal price because
 * reactivating a presentation may need its price to be created in the same
 * transaction.
 */
export class CambiarEstadoPresentacionDto {
  @ApiProperty({ enum: EstadoGenerico })
  @IsEnum(EstadoGenerico)
  estado!: EstadoGenerico;

  @ApiPropertyOptional({
    description:
      'Precio comercial de la presentación en la lista principal; solo al activar una presentación sin precio',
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
    description:
      'Compatibilidad: precio por unidad física en la lista principal; solo al activar una presentación sin precio',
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
