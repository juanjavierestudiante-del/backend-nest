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

  @ApiPropertyOptional({ enum: STATUSES })
  @IsOptional()
  @IsIn(STATUSES)
  categoryStatus?: string;

  @ApiPropertyOptional({ description: 'Aplicar la sugerencia pendiente del agente' })
  @IsOptional()
  @IsBoolean()
  usePendingSuggestion?: boolean;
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

  @ApiPropertyOptional({ type: [DiferencialPropuestaDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => DiferencialPropuestaDto)
  differentiators?: DiferencialPropuestaDto[];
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
}

export class SolicitarPropuestaDto {
  @ApiPropertyOptional({ type: [String], maxItems: 6 })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(6)
  @IsString({ each: true })
  attachmentIds?: string[];
}
