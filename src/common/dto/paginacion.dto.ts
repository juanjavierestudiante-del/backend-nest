import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

export const PAGINACION_LIMITE_POR_DEFECTO = 20;
export const PAGINACION_LIMITE_MAXIMO = 50;

/** Offset pagination shared by every list endpoint (page/limit + meta.total). */
export class PaginacionDto {
  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({
    default: PAGINACION_LIMITE_POR_DEFECTO,
    minimum: 1,
    maximum: PAGINACION_LIMITE_MAXIMO,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(PAGINACION_LIMITE_MAXIMO)
  limit: number = PAGINACION_LIMITE_POR_DEFECTO;
}

export class PaginacionMetaDto {
  @ApiProperty() page!: number;
  @ApiProperty() limit!: number;
  @ApiProperty() total!: number;
}
