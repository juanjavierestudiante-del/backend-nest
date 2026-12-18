import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional } from 'class-validator';
import { PaginacionDto } from './paginacion.dto.js';

function parseBooleanQuery({ value }: { value: unknown }): unknown {
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  return value;
}

/** Shared pagination for admin listings, with an optional filter for inactive rows. */
export class ListarAdminQueryDto extends PaginacionDto {
  @ApiPropertyOptional({
    description: 'Incluir registros desactivados/inactivos (por defecto true en la API)',
    default: true,
  })
  @IsOptional()
  @Transform(parseBooleanQuery)
  @IsBoolean()
  mostrarDesactivados?: boolean;
}
