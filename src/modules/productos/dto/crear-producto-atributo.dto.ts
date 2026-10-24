import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';

/**
 * Decimal(12,4) values arrive as strings so no precision is lost in JSON.
 * The pattern mirrors the column capacity and rejects exponent notation.
 */
export const DECIMAL_12_4 = /^-?\d{1,8}(\.\d{1,4})?$/;

export class CrearProductoAtributoDto {
  @ApiProperty({ description: 'ID del atributo secundario', example: 2 })
  @IsInt()
  @Min(1)
  idAtributo!: number;

  @ApiPropertyOptional({
    description: 'Valor para atributos de tipo TEXTO',
    maxLength: 255,
    nullable: true,
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || null : value,
  )
  @IsString()
  @MaxLength(255)
  valorTexto?: string | null;

  @ApiPropertyOptional({
    description: 'Valor decimal para atributos de tipo NUMERO (string, hasta 4 decimales)',
    example: '12.5000',
    nullable: true,
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || null : value,
  )
  @IsString()
  @Matches(DECIMAL_12_4, {
    message: 'valorNumero debe ser un decimal con hasta 8 enteros y 4 decimales.',
  })
  valorNumero?: string | null;

  @ApiPropertyOptional({
    description: 'Valor para atributos de tipo BOOLEANO',
    nullable: true,
  })
  @IsOptional()
  @IsBoolean()
  valorBooleano?: boolean | null;

  @ApiPropertyOptional({ description: 'Orden de presentación del atributo', default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  orden?: number;
}
