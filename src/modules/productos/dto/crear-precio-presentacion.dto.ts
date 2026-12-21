import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsInt, IsOptional, IsString, Matches, Min } from 'class-validator';
import { DECIMAL_POSITIVO_12_4 } from './crear-presentacion.dto.js';

/**
 * A price belongs to exactly one (list, presentation) pair. The list comes
 * from the route; the presentation is sent in the body.
 */
export class CrearPrecioPresentacionDto {
  @ApiProperty({ description: 'Presentación del mismo producto', example: 12 })
  @IsInt()
  @Min(1)
  idPresentacion!: number;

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
    description: 'Compatibilidad: precio por unidad física (string, hasta 4 decimales)',
    example: '0.1800',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Matches(DECIMAL_POSITIVO_12_4, {
    message: 'precioUnitario debe ser un decimal positivo con hasta 8 enteros y 4 decimales.',
  })
  precioUnitario?: string;
}
