import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsInt, IsOptional, IsString, MaxLength, Min, MinLength } from 'class-validator';

/**
 * Secondary price list. The principal list is created by a database trigger
 * and cannot be created through the API.
 */
export class CrearListaPrecioDto {
  @ApiProperty({ description: 'Nombre visible de la lista', example: 'Colores' })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  nombre!: string;

  @ApiPropertyOptional({ description: 'Orden de la lista', default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  orden?: number;
}
