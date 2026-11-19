import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { EstadoGenerico } from '@prisma/client';
import { ImagenVarianteDto } from '../../imagenes/dto/imagenes.dto.js';

export class VarianteAdminDto {
  @ApiProperty() idVariante!: number;
  @ApiProperty() idProducto!: number;
  @ApiPropertyOptional({ nullable: true }) idValor!: number | null;
  @ApiPropertyOptional({ nullable: true }) valor!: string | null;
  @ApiProperty() idListaPrecio!: number;
  @ApiProperty() listaPrecioNombre!: string;
  @ApiPropertyOptional({ nullable: true }) idMarca!: number | null;
  @ApiPropertyOptional({ nullable: true }) marcaNombre!: string | null;
  @ApiProperty({ description: 'Generado por trigger; inmutable' }) sku!: string;
  @ApiPropertyOptional({ nullable: true }) codigoBarras!: string | null;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '1.25',
    description: 'Peso con hasta 2 decimales',
  })
  peso!: string | null;
  @ApiProperty({ enum: EstadoGenerico }) estado!: EstadoGenerico;
  @ApiProperty({ type: [ImagenVarianteDto] }) imagenes!: ImagenVarianteDto[];
}

export class VarianteRespuestaDto {
  @ApiProperty({ type: VarianteAdminDto }) data!: VarianteAdminDto;
}

export class VariantesRespuestaDto {
  @ApiProperty({ type: [VarianteAdminDto] }) data!: VarianteAdminDto[];
}
