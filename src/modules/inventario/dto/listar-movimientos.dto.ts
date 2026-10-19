import { ApiPropertyOptional } from '@nestjs/swagger';
import { TipoMovimiento } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsDate, IsEnum, IsInt, IsOptional, Min } from 'class-validator';
import { PaginacionDto } from '../../../common/dto/paginacion.dto.js';

/** Optional filters for the inventory movement history. */
export class ListarMovimientosDto extends PaginacionDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  idVariante?: number;

  @ApiPropertyOptional({ enum: TipoMovimiento })
  @IsOptional()
  @IsEnum(TipoMovimiento)
  tipo?: TipoMovimiento;

  @ApiPropertyOptional({ description: 'ISO 8601 lower bound (inclusive).' })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  desde?: Date;

  @ApiPropertyOptional({ description: 'ISO 8601 upper bound (inclusive).' })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  hasta?: Date;
}
