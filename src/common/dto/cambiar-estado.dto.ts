import { ApiProperty } from '@nestjs/swagger';
import { EstadoGenerico } from '@prisma/client';
import { IsEnum } from 'class-validator';

/** Shared body for the `PATCH /:id/estado` endpoints. */
export class CambiarEstadoDto {
  @ApiProperty({ enum: EstadoGenerico })
  @IsEnum(EstadoGenerico)
  estado!: EstadoGenerico;
}
