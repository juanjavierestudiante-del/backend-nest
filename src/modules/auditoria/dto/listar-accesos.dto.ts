import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsEnum, IsISO8601, IsInt, IsOptional, Min } from 'class-validator';
import { EventoAcceso } from '@prisma/client';
import { PaginacionDto } from '../../../common/dto/paginacion.dto.js';

export class ListarAccesosDto extends PaginacionDto {
  @ApiPropertyOptional({ description: 'Filtra por id de usuario' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  idUsuario?: number;

  @ApiPropertyOptional({ enum: EventoAcceso })
  @IsOptional()
  @IsEnum(EventoAcceso)
  evento?: EventoAcceso;

  @ApiPropertyOptional({ example: '2026-12-01T00:00:00.000Z' })
  @IsOptional()
  @IsISO8601()
  desde?: string;

  @ApiPropertyOptional({ example: '2026-12-31T23:59:59.999Z' })
  @IsOptional()
  @IsISO8601()
  hasta?: string;
}
