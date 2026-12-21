import { Transform } from 'class-transformer';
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
import type { TextMatchStrategy } from '../images/image-preparation.types.js';

const trim = (value: unknown): unknown => (typeof value === 'string' ? value.trim() : value);

export class CrearBusquedaImagenExploratoriaDto {
  @ApiProperty({
    description: 'Descripción textual de la imagen a buscar',
    minLength: 1,
    maxLength: 500,
  })
  @Transform(({ value }: { value: unknown }) => trim(value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  text!: string;

  @ApiPropertyOptional({
    description: 'Estrategia de coincidencia textual',
    enum: ['all_terms', 'any_terms'],
    default: 'all_terms',
  })
  @IsOptional()
  @IsIn(['all_terms', 'any_terms'])
  textMatch?: TextMatchStrategy;

  @ApiPropertyOptional({
    description: 'Cantidad máxima de resultados',
    minimum: 1,
    maximum: 50,
    default: 10,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(50)
  maxResults?: number;

  @ApiProperty({
    description: 'Clave de idempotencia de la operación',
    minLength: 1,
    maxLength: 200,
  })
  @Transform(({ value }: { value: unknown }) => trim(value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  idempotencyKey!: string;
}
