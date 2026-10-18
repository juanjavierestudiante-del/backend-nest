import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { TipoMovimiento } from '@prisma/client';
import { IsEnum, IsInt, IsOptional, IsString, MaxLength, NotEquals } from 'class-validator';

/** Manual inventory movement (Ajuste, Merma, Conteo, Compra, IngresoInicial). */
export class MovimientoManualDto {
  @ApiProperty()
  @IsInt()
  idVariante!: number;

  @ApiProperty({ enum: TipoMovimiento })
  @IsEnum(TipoMovimiento)
  tipo!: TipoMovimiento;

  @ApiProperty({ description: 'Signed quantity in physical units; must not be zero.' })
  @IsInt()
  @NotEquals(0)
  cantidad!: number;

  @ApiPropertyOptional({ maxLength: 255 })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  motivo?: string;
}
