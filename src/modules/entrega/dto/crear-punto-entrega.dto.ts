import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { EstadoGenerico, TipoPuntoEntrega } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsString, MaxLength, Min, NotEquals } from 'class-validator';

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class CrearPuntoEntregaDto {
  @ApiProperty({ maxLength: 150 })
  @Transform(trim)
  @IsString()
  @NotEquals('')
  @MaxLength(150)
  nombre!: string;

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

  @ApiProperty({ enum: EstadoGenerico, default: EstadoGenerico.Activo })
  @IsOptional()
  @IsEnum(EstadoGenerico)
  estado?: EstadoGenerico;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  orden?: number;

  @ApiProperty({ enum: TipoPuntoEntrega })
  @IsEnum(TipoPuntoEntrega)
  tipo!: TipoPuntoEntrega;
}
