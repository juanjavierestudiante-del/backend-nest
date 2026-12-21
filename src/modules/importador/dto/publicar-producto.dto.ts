import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  Equals,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export const DECIMAL_PRECIO_PUBLICACION = /^\d{1,8}(\.\d{1,4})?$/;

export class PrecioPresentacionPublicacionDto {
  @ApiProperty({ description: 'ID de la presentación del borrador' })
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  presentacionId!: string;

  @ApiPropertyOptional({
    description: 'Precio comercial de la presentación (por paquete en PACK; por unidad en el resto)',
    example: '8.0000',
  })
  @IsOptional()
  @IsString()
  @Matches(DECIMAL_PRECIO_PUBLICACION, {
    message: 'precioComercial debe ser un decimal positivo con hasta 4 decimales.',
  })
  precioComercial?: string;

  @ApiPropertyOptional({
    description: 'Compatibilidad: precio por unidad física en la lista principal (hasta 4 decimales)',
    example: '0.5000',
  })
  @IsOptional()
  @IsString()
  @Matches(DECIMAL_PRECIO_PUBLICACION, {
    message: 'precioUnitario debe ser un decimal positivo con hasta 4 decimales.',
  })
  precioUnitario?: string;
}

export class PublicarProductoDto {
  @ApiProperty({
    description: 'Confirmación explícita de que se escribirá en el catálogo real',
  })
  @IsBoolean()
  @Equals(true, {
    message: 'Debes confirmar que el producto se creará en el catálogo real.',
  })
  confirmar!: boolean;

  @ApiPropertyOptional({
    description: 'Fingerprint de la ficha aprobada que el usuario está publicando',
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  expectedFingerprint?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  expectedRevision?: number;

  @ApiProperty({
    type: [PrecioPresentacionPublicacionDto],
    description: 'Precio por presentación activa del borrador',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => PrecioPresentacionPublicacionDto)
  preciosPresentacion!: PrecioPresentacionPublicacionDto[];
}
