import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsNumber, IsOptional, IsString, MaxLength, Min } from 'class-validator';

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class ConfigurarEntregaDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  deliveryHabilitado?: boolean;

  @ApiPropertyOptional({ type: Number, minimum: 0 })
  @Transform(({ value }) => (value === '' ? null : value))
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  montoMinimoDelivery?: number;

  @ApiPropertyOptional({ nullable: true, maxLength: 255 })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(255)
  mensajeDelivery?: string | null;
}
