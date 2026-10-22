import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { TipoAtributo, TipoVisualizacionAtributo } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsEnum, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class CrearAtributoDto {
  @ApiProperty({ maxLength: 100 })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  nombre!: string;

  @ApiPropertyOptional({ enum: TipoAtributo, default: TipoAtributo.TEXTO })
  @IsOptional()
  @IsEnum(TipoAtributo)
  tipo?: TipoAtributo;

  @ApiPropertyOptional({
    maxLength: 20,
    description: 'Only allowed when tipo is NUMERO.',
  })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(20)
  unidad?: string | null;

  @ApiPropertyOptional({
    enum: TipoVisualizacionAtributo,
    default: TipoVisualizacionAtributo.text,
  })
  @IsOptional()
  @IsEnum(TipoVisualizacionAtributo)
  tipoVisualizacion?: TipoVisualizacionAtributo;
}
