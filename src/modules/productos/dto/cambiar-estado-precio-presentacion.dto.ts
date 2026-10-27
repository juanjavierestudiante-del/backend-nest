import { ApiProperty } from '@nestjs/swagger';
import { EstadoGenerico } from '@prisma/client';
import { IsEnum } from 'class-validator';

export class CambiarEstadoPrecioPresentacionDto {
  @ApiProperty({ enum: EstadoGenerico })
  @IsEnum(EstadoGenerico)
  estado!: EstadoGenerico;
}
