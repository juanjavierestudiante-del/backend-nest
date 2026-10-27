import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsInt, IsOptional, IsString, MaxLength, Min, MinLength } from 'class-validator';

export class ActualizarListaPrecioDto {
  @ApiPropertyOptional({ description: 'Nuevo nombre de la lista', example: 'Mayorista' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  nombre?: string;

  @ApiPropertyOptional({ description: 'Orden de la lista' })
  @IsOptional()
  @IsInt()
  @Min(0)
  orden?: number;
}
