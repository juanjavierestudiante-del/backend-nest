import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, IsString, Matches, MaxLength, Min } from 'class-validator';
import { DECIMAL_12_4 } from './crear-producto-atributo.dto.js';

export class ActualizarProductoAtributoDto {
  @ApiPropertyOptional({
    description: 'Nuevo valor para atributos de tipo TEXTO',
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
    description: 'Nuevo valor decimal para atributos de tipo NUMERO (string, hasta 4 decimales)',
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
    description: 'Nuevo valor para atributos de tipo BOOLEANO',
    nullable: true,
  })
  @IsOptional()
  @IsBoolean()
  valorBooleano?: boolean | null;

  @ApiPropertyOptional({ description: 'Orden de presentación del atributo' })
  @IsOptional()
  @IsInt()
  @Min(0)
  orden?: number;
}
