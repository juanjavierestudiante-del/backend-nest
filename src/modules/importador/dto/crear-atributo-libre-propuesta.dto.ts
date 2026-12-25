import { Transform } from 'class-transformer';
import {
  IsDefined,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

const trim = (value: unknown): unknown => (typeof value === 'string' ? value.trim() : value);

export class CrearAtributoLibrePropuestaDto {
  @ApiProperty({ description: 'Nombre del atributo secundario', maxLength: 100 })
  @Transform(({ value }: { value: unknown }) => trim(value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @ApiProperty({
    description: 'Valor del atributo; el tipo se valida contra TEXTO/NUMERO/BOOLEANO',
  })
  @IsDefined()
  value!: string | number | boolean;

  @ApiProperty({ enum: ['TEXTO', 'NUMERO', 'BOOLEANO'] })
  @IsIn(['TEXTO', 'NUMERO', 'BOOLEANO'])
  type!: 'TEXTO' | 'NUMERO' | 'BOOLEANO';

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;
}
