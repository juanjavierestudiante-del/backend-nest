import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

const trim = (value: unknown): unknown => (typeof value === 'string' ? value.trim() : value);
const WORK_MODES = ['new', 'reference', 'existing-copy'] as const;

export class CrearBorradorDto {
  @ApiProperty({ description: 'Nombre provisional del producto', maxLength: 150 })
  @Transform(({ value }: { value: unknown }) => trim(value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  name!: string;

  @ApiProperty({ description: 'Mensaje inicial para el agente', maxLength: 5000 })
  @Transform(({ value }: { value: unknown }) => trim(value))
  @IsString()
  @MaxLength(5000)
  initialMessage!: string;

  @ApiPropertyOptional({
    description: 'Modo de creación del borrador',
    enum: WORK_MODES,
    default: 'new',
  })
  @IsOptional()
  @IsIn(WORK_MODES)
  mode?: (typeof WORK_MODES)[number];

  @ApiPropertyOptional({
    description: 'Producto activo de referencia u original para copia editable',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  productId?: number;
}

export class BuscarProductosImportadorDto {
  @ApiPropertyOptional({ description: 'Búsqueda por nombre de producto activo', maxLength: 100 })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => trim(value))
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ description: 'Máximo de resultados (1-50)', default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}

export class ActualizarBorradorDto {
  @ApiProperty({ description: 'Nombre provisional del producto', maxLength: 150 })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => trim(value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  name?: string;

  @ApiPropertyOptional({ description: 'Mensaje inicial del borrador', maxLength: 5000 })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => trim(value))
  @IsString()
  @MaxLength(5000)
  initialMessage?: string;

  @ApiProperty({ description: 'Revisión que el cliente leyó, para evitar sobrescrituras' })
  @IsInt()
  @Min(0)
  revision!: number;
}
