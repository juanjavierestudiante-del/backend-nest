import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, Matches } from 'class-validator';
import { DECIMAL_POSITIVO_12_4 } from './crear-presentacion.dto.js';

export class ActualizarPrecioPresentacionDto {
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
    description: 'Compatibilidad: nuevo precio por unidad física (string, hasta 4 decimales)',
    example: '0.2300',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Matches(DECIMAL_POSITIVO_12_4, {
    message: 'precioUnitario debe ser un decimal positivo con hasta 8 enteros y 4 decimales.',
  })
  precioUnitario?: string;
}
