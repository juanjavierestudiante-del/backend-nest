import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { EstadoProducto } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';

export class CambiarEstadoProductoDto {
  @ApiProperty({ enum: EstadoProducto })
  @IsEnum(EstadoProducto)
  estado!: EstadoProducto;

  @ApiPropertyOptional({
    description: 'Motivo de la desactivación; solo aplica a Inactivo y Descontinuado',
    maxLength: 255,
    nullable: true,
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || null : value,
  )
  @IsString()
  @MaxLength(255)
  motivo?: string | null;
}
