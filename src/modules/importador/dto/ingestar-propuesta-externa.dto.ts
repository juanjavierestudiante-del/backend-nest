import { Transform } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

const trim = (value: unknown): unknown => (typeof value === 'string' ? value.trim() : value);
const SCOPES = ['all', 'product', 'attributes', 'variants', 'colors', 'presentations'] as const;

export class IngestarPropuestaExternaDto {
  @ApiProperty({
    description:
      'Texto o JSON de la propuesta estructurada v1.0 generada por el agente OpenCode externo.',
    maxLength: 200000,
  })
  @Transform(({ value }: { value: unknown }) => trim(value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(200000)
  text!: string;

  @ApiPropertyOptional({ enum: SCOPES, default: 'all' })
  @IsOptional()
  @IsIn(SCOPES)
  scope?: (typeof SCOPES)[number];

  @ApiPropertyOptional({ description: 'Revisión del borrador que el cliente leyó' })
  @IsOptional()
  @IsInt()
  @Min(0)
  expectedRevision?: number;

  @ApiPropertyOptional({ description: 'Instrucción breve del usuario para el historial' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  instruction?: string;
}
