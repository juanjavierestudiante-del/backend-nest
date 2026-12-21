import { Transform } from 'class-transformer';
import {
  IsInt,
  IsNotEmpty,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

const trim = (value: unknown): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class DescartarCandidatoImagenDto {
  @ApiProperty({
    description: 'Revisión esperada de la preparación de imágenes',
    minimum: 0,
  })
  @IsInt()
  @Min(0)
  expectedRevision!: number;

  @ApiProperty({
    description: 'Clave de idempotencia del descarte',
    minLength: 1,
    maxLength: 200,
  })
  @Transform(({ value }: { value: unknown }) => trim(value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  idempotencyKey!: string;
}
