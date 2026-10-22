import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

const trim = ({ value }: { value: unknown }): unknown => {
  if (typeof value !== 'string') return value;
  const limpio = value.trim();
  return limpio === '' ? null : limpio;
};

export class CrearValorAtributoDto {
  @ApiProperty({ maxLength: 100 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  valor!: string;

  @ApiPropertyOptional({
    maxLength: 255,
    nullable: true,
    description: 'Hex color (#RGB or #RRGGBB) when the attribute uses color display.',
  })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(255)
  visualValue?: string | null;
}
