import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsInt, IsString, Matches, Min } from 'class-validator';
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

  @ApiProperty({
    description: 'Precio por unidad física (string, hasta 4 decimales)',
    example: '0.1800',
  })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Matches(DECIMAL_POSITIVO_12_4, {
    message: 'precioUnitario debe ser un decimal positivo con hasta 8 enteros y 4 decimales.',
  })
  precioUnitario!: string;
}
