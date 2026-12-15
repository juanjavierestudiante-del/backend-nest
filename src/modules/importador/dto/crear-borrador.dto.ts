import { Transform } from 'class-transformer';
import { IsInt, IsNotEmpty, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

const trim = (value: unknown): unknown => (typeof value === 'string' ? value.trim() : value);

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
