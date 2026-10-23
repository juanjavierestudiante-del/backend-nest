import { ApiPropertyOptional } from '@nestjs/swagger';
import { EstadoGenerico, TipoPuntoEntrega } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class ActualizarPuntoEntregaDto {
  @ApiPropertyOptional({ maxLength: 150 })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(150)
  nombre?: string;

  @ApiPropertyOptional({ maxLength: 500, nullable: true })
  @Transform(trim)
  @IsOptional()
  @IsString()
  descripcion?: string | null;

  @ApiPropertyOptional({ maxLength: 255, nullable: true })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(255)
  referencia?: string | null;

  @ApiPropertyOptional({ enum: EstadoGenerico })
  @IsOptional()
  @IsEnum(EstadoGenerico)
  estado?: EstadoGenerico;

  @ApiPropertyOptional({ minimum: 0 })
  @Type(() => Number)
  @IsOptional()
  @IsInt()
  @Min(0)
  orden?: number;

  @ApiPropertyOptional({ enum: TipoPuntoEntrega })
  @IsOptional()
  @IsEnum(TipoPuntoEntrega)
  tipo?: TipoPuntoEntrega;
}
