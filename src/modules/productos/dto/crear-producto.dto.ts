import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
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

export class CrearProductoDto {
  @ApiProperty({ description: 'ID de la categoría hoja a la que pertenece el producto', example: 1 })
  @IsInt()
  @Min(1)
  idCategoria!: number;

  @ApiPropertyOptional({
    description: 'ID del atributo principal (ej: Color). Si se omite, el producto no tendrá variantes dinámicas.',
    example: 1,
    nullable: true,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  idAtributoPrincipal?: number | null;

  @ApiProperty({ description: 'Nombre del producto', example: 'Globo Cromado 12 Pulgadas', maxLength: 150 })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  nombre!: string;

  @ApiPropertyOptional({
    description: 'Descripción corta del producto',
    example: 'Globos efecto espejo para decoración',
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
    default: false,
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
