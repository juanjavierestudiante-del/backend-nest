import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

const STATUSES = ['proposed', 'accepted', 'rejected', 'edited', 'needs_confirmation'];

export class DiferencialPropuestaDto {
  @ApiProperty({ description: 'Nombre del atributo diferenciador', maxLength: 100 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  attribute!: string;

  @ApiPropertyOptional({ description: 'Valor del diferenciador' })
  @IsOptional()
  value?: string | number | boolean | null;
}

export class ActualizarProductoPropuestaDto {
  @ApiPropertyOptional({ enum: STATUSES })
  @IsOptional()
  @IsIn(STATUSES)
  status?: string;

  @ApiPropertyOptional({ maxLength: 150, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(150)
  name?: string | null;

  @ApiPropertyOptional({ maxLength: 255, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  shortDescription?: string | null;

  @ApiPropertyOptional({ maxLength: 100, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  brand?: string | null;

  @ApiPropertyOptional({ maxLength: 3000, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(3000)
  description?: string | null;

  @ApiPropertyOptional({ enum: STATUSES })
  @IsOptional()
  @IsIn(STATUSES)
  categoryStatus?: string;

  @ApiPropertyOptional({ description: 'Aplicar la sugerencia pendiente del agente' })
  @IsOptional()
  @IsBoolean()
  usePendingSuggestion?: boolean;

  @ApiPropertyOptional({ description: 'Descartar la sugerencia pendiente del agente' })
  @IsOptional()
  @IsBoolean()
  dismissPendingSuggestion?: boolean;
}

export class ActualizarAtributoPropuestaDto {
  @ApiPropertyOptional({ enum: STATUSES })
  @IsOptional()
  @IsIn(STATUSES)
  status?: string;

  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ description: 'Nuevo valor propuesto' })
  @IsOptional()
  value?: string | number | boolean | null;

  @ApiPropertyOptional({ enum: ['TEXTO', 'NUMERO', 'BOOLEANO', 'unknown'] })
  @IsOptional()
  @IsIn(['TEXTO', 'NUMERO', 'BOOLEANO', 'unknown'])
  type?: string;

  @ApiPropertyOptional({ description: 'Aplicar la sugerencia pendiente del agente' })
  @IsOptional()
  @IsBoolean()
  usePendingSuggestion?: boolean;

  @ApiPropertyOptional({ description: 'Descartar la sugerencia pendiente del agente' })
  @IsOptional()
  @IsBoolean()
  dismissPendingSuggestion?: boolean;
}

export class EstablecerCategoriaPropuestaDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  idCategoria?: number;

  @ApiPropertyOptional({ description: 'Padre opcional para una categoría nueva' })
  @IsOptional()
  @IsInt()
  @Min(1)
  idCategoriaPadre?: number | null;

  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ maxLength: 150 })
  @IsOptional()
  @IsString()
  @MaxLength(150)
  slug?: string;

  @ApiPropertyOptional({
    enum: ['proposed', 'accepted', 'rejected', 'edited', 'needs_confirmation'],
    description: 'Confirmar o rechazar la categoría actualmente propuesta',
  })
  @IsOptional()
  @IsIn(['proposed', 'accepted', 'rejected', 'edited', 'needs_confirmation'])
  status?: string;
}

export class CrearAtributoPropuestaDto {
  @ApiProperty()
  @IsInt()
  @Min(1)
  idAtributo!: number;

  @ApiProperty()
  @IsInt()
  @Min(1)
  idValor!: number;

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;
}

export class CrearPresentacionPropuestaDto {
  @ApiProperty({ maxLength: 100 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @ApiProperty()
  @IsInt()
  @Min(1)
  unitsReference!: number;

  @ApiProperty()
  @IsInt()
  @Min(1)
  minimum!: number;

  @ApiProperty()
  @IsInt()
  @Min(1)
  step!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  order?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  principal?: boolean;

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;
}

export class ActualizarEjeVariantePropuestaDto {
  @ApiPropertyOptional({ enum: STATUSES })
  @IsOptional()
  @IsIn(STATUSES)
  status?: string;

  @ApiPropertyOptional({ maxLength: 100, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  attributeName?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  noVariantsConfirmed?: boolean;

  @ApiPropertyOptional({ description: 'Aplicar la sugerencia pendiente del agente' })
  @IsOptional()
  @IsBoolean()
  usePendingSuggestion?: boolean;

  @ApiPropertyOptional({ description: 'Descartar la sugerencia pendiente del agente' })
  @IsOptional()
  @IsBoolean()
  dismissPendingSuggestion?: boolean;
}

export class ActualizarVariantePropuestaDto {
  @ApiPropertyOptional({ enum: STATUSES })
  @IsOptional()
  @IsIn(STATUSES)
  status?: string;

  @ApiPropertyOptional({ maxLength: 150 })
  @IsOptional()
  @IsString()
  @MaxLength(150)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  order?: number;

  @ApiPropertyOptional({ type: [DiferencialPropuestaDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => DiferencialPropuestaDto)
  differentiators?: DiferencialPropuestaDto[];

  @ApiPropertyOptional({ description: 'Aplicar la sugerencia pendiente del agente' })
  @IsOptional()
  @IsBoolean()
  usePendingSuggestion?: boolean;

  @ApiPropertyOptional({ description: 'Descartar la sugerencia pendiente del agente' })
  @IsOptional()
  @IsBoolean()
  dismissPendingSuggestion?: boolean;
}

export class CrearVariantePropuestaDto {
  @ApiProperty({ maxLength: 150 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  name!: string;

  @ApiProperty({ type: [DiferencialPropuestaDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => DiferencialPropuestaDto)
  differentiators!: DiferencialPropuestaDto[];

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  order?: number;
}

export class ActualizarPresentacionPropuestaDto {
  @ApiPropertyOptional({ enum: STATUSES })
  @IsOptional()
  @IsIn(STATUSES)
  status?: string;

  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  unitsReference?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  minimum?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  step?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  order?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  principal?: boolean;

  @ApiPropertyOptional({ description: 'Aplicar la sugerencia pendiente del agente' })
  @IsOptional()
  @IsBoolean()
  usePendingSuggestion?: boolean;

  @ApiPropertyOptional({ description: 'Descartar la sugerencia pendiente del agente' })
  @IsOptional()
  @IsBoolean()
  dismissPendingSuggestion?: boolean;
}

export class SolicitarPropuestaDto {
  @ApiPropertyOptional({ type: [String], maxItems: 6 })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(6)
  @IsString({ each: true })
  attachmentIds?: string[];

  @ApiPropertyOptional({
    enum: ['all', 'product', 'attributes', 'variants', 'colors', 'presentations'],
  })
  @IsOptional()
  @IsIn(['all', 'product', 'attributes', 'variants', 'colors', 'presentations'])
  scope?: string;

  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  instruction?: string;
}

export class AprobarFichaPropuestaDto {
  @ApiPropertyOptional({
    description: 'Comprobación optimista del fingerprint visible; el backend calcula el vigente.',
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  expectedFingerprint?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  expectedRevision?: number;
}
