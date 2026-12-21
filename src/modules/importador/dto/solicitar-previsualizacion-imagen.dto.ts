import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

const trim = (value: unknown): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class SeleccionOrigenPrevisualizacionDto {
  @ApiProperty({
    description: 'Proveedor del origen que se desea usar como fuente de miniatura',
    minLength: 1,
    maxLength: 200,
  })
  @Transform(({ value }: { value: unknown }) => trim(value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  provider!: string;

  @ApiProperty({
    description: 'Identificador del resultado del proveedor para ese origen',
    minLength: 1,
    maxLength: 500,
  })
  @Transform(({ value }: { value: unknown }) => trim(value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  providerResultId!: string;

  @ApiProperty({
    description: 'Modalidad del origen seleccionado',
    enum: ['text', 'visual', 'combined'],
  })
  @IsIn(['text', 'visual', 'combined'])
  modality!: 'text' | 'visual' | 'combined';
}

export class SolicitarPrevisualizacionImagenDto {
  @ApiProperty({
    description: 'Clave de idempotencia de la solicitud de previsualización',
    minLength: 1,
    maxLength: 200,
  })
  @Transform(({ value }: { value: unknown }) => trim(value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  idempotencyKey!: string;

  @ApiPropertyOptional({
    description:
      'Selección explícita de un origen cuando el candidato tiene varias fuentes de previsualización',
    type: SeleccionOrigenPrevisualizacionDto,
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => SeleccionOrigenPrevisualizacionDto)
  origin?: SeleccionOrigenPrevisualizacionDto;
}
