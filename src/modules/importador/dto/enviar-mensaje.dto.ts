import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

const trim = (value: unknown): unknown => (typeof value === 'string' ? value.trim() : value);

export class EnviarMensajeDto {
  @ApiProperty({ description: 'Mensaje para el agente', maxLength: 8000 })
  @Transform(({ value }: { value: unknown }) => trim(value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(8000)
  text!: string;

  @ApiPropertyOptional({
    description: 'Adjuntos del borrador que se envían al modelo',
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(6)
  @IsString({ each: true })
  attachmentIds?: string[];
}
