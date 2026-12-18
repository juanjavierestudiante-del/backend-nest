import { ApiPropertyOptional } from '@nestjs/swagger';
import { EstadoProducto } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsString, Min } from 'class-validator';
import { ListarAdminQueryDto } from '../../../common/dto/listar-admin.dto.js';

export class ListarProductosAdminDto extends ListarAdminQueryDto {
  @ApiPropertyOptional({ description: 'Filtrar por ID de categoría' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  idCategoria?: number;

  @ApiPropertyOptional({ description: 'Filtrar por estado del producto', enum: EstadoProducto })
  @IsOptional()
  @IsEnum(EstadoProducto)
  estado?: EstadoProducto;

  @ApiPropertyOptional({ description: 'Búsqueda por texto en nombre o slug' })
  @IsOptional()
  @IsString()
  busqueda?: string;
}
