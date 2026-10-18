import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { MetodoEntrega } from '@prisma/client';
import { IsEnum, IsInt, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

/**
 * Order lines are taken from the user's server-side cart, so this DTO only
 * carries contact and delivery data.
 */
export class CrearPedidoDto {
  @ApiProperty({ maxLength: 150 })
  @IsString()
  @MinLength(1)
  @MaxLength(150)
  nombreContacto!: string;

  @ApiProperty({ maxLength: 50 })
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  telefonoContacto!: string;

  @ApiPropertyOptional({ enum: MetodoEntrega })
  @IsOptional()
  @IsEnum(MetodoEntrega)
  metodoEntrega?: MetodoEntrega;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  idPuntoEntrega?: number;

  @ApiPropertyOptional({ maxLength: 255 })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  direccionEntrega?: string;

  @ApiPropertyOptional({ maxLength: 150 })
  @IsOptional()
  @IsString()
  @MaxLength(150)
  deliveryZona?: string;

  @ApiPropertyOptional({ maxLength: 255 })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  deliveryDireccion?: string;

  @ApiPropertyOptional({ maxLength: 255 })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  deliveryReferencia?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notas?: string;
}
