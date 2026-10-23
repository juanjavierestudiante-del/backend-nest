import { ApiPropertyOptional } from '@nestjs/swagger';
import { EstadoGenerico, TipoPuntoEntrega } from '@prisma/client';
import { IsEnum, IsOptional } from 'class-validator';
import { PaginacionDto } from '../../../common/dto/paginacion.dto.js';

/** Public listing: pagination plus the optional pickup/delivery type filter. */
export class ListarPuntosPublicosQueryDto extends PaginacionDto {
  @ApiPropertyOptional({ enum: TipoPuntoEntrega })
  @IsOptional()
  @IsEnum(TipoPuntoEntrega)
  tipo?: TipoPuntoEntrega;
}

/** Admin listing: pagination plus optional state and type filters. */
export class ListarPuntosAdminQueryDto extends PaginacionDto {
  @ApiPropertyOptional({ enum: EstadoGenerico })
  @IsOptional()
  @IsEnum(EstadoGenerico)
  estado?: EstadoGenerico;

  @ApiPropertyOptional({ enum: TipoPuntoEntrega })
  @IsOptional()
  @IsEnum(TipoPuntoEntrega)
  tipo?: TipoPuntoEntrega;
}
