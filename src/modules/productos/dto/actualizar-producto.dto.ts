import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';

export class ActualizarProductoDto {
  @ApiPropertyOptional({ description: 'ID de la nueva categoría hoja', example: 2 })
  @IsOptional()
  @IsInt()
  @Min(1)
  idCategoria?: number;

  @ApiPropertyOptional({ description: 'Nuevo nombre del producto', example: 'Globo Cromado Premium 12 Pulgadas', maxLength: 150 })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  nombre?: string;

  @ApiPropertyOptional({
    description: 'Descripción corta del producto',
    maxLength: 255,
    nullable: true,
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || null : value,
  )
  @IsString()
  @MaxLength(255)
  descripcionCorta?: string | null;

  @ApiPropertyOptional({
    description: 'Descripción detallada del producto',
    nullable: true,
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || null : value,
  )
  @IsString()
  descripcion?: string | null;

  @ApiPropertyOptional({
    description: 'Indica si el producto es destacado en portada',
  })
  @IsOptional()
  @IsBoolean()
  destacado?: boolean;

  @ApiPropertyOptional({
    description: 'Título SEO del producto',
    maxLength: 160,
    nullable: true,
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || null : value,
  )
  @IsString()
  @MaxLength(160)
  metaTitulo?: string | null;

  @ApiPropertyOptional({
    description: 'Descripción SEO del producto',
    maxLength: 255,
    nullable: true,
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || null : value,
  )
  @IsString()
  @MaxLength(255)
  metaDescripcion?: string | null;
}
