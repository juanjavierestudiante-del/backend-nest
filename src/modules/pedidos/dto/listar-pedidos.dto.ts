import { ApiPropertyOptional } from '@nestjs/swagger';
import { EstadoPedido } from '@prisma/client';
import { IsEnum, IsOptional } from 'class-validator';
import { PaginacionDto } from '../../../common/dto/paginacion.dto.js';

/** Admin order listing query: pagination plus an optional state filter. */
export class ListarPedidosAdminDto extends PaginacionDto {
  @ApiPropertyOptional({ enum: EstadoPedido })
  @IsOptional()
  @IsEnum(EstadoPedido)
  estado?: EstadoPedido;
}
