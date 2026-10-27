import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsString, Matches } from 'class-validator';
import { DECIMAL_POSITIVO_12_4 } from './crear-presentacion.dto.js';

export class ActualizarPrecioPresentacionDto {
  @ApiProperty({
    description: 'Nuevo precio por unidad física (string, hasta 4 decimales)',
    example: '0.2300',
  })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Matches(DECIMAL_POSITIVO_12_4, {
    message: 'precioUnitario debe ser un decimal positivo con hasta 8 enteros y 4 decimales.',
  })
  precioUnitario!: string;
}
