import { ApiProperty } from '@nestjs/swagger';
import { EstadoGenerico } from '@prisma/client';

export class PrecioPresentacionAdminDto {
  @ApiProperty() idPrecio!: number;
  @ApiProperty() idListaPrecio!: number;
  @ApiProperty() idPresentacion!: number;
  @ApiProperty() presentacionNombre!: string;
  @ApiProperty({
    type: String,
    example: '8.0000',
    description: 'Precio comercial de la presentación (fuente de verdad)',
  })
  precioComercial!: string;
  @ApiProperty({
    type: String,
    example: '0.6667',
    description: 'Precio por unidad física (referencia derivada)',
  })
  precioUnitario!: string;
  @ApiProperty({ enum: EstadoGenerico }) estado!: EstadoGenerico;
}

export class PrecioPresentacionRespuestaDto {
  @ApiProperty({ type: PrecioPresentacionAdminDto }) data!: PrecioPresentacionAdminDto;
}

export class PreciosPresentacionRespuestaDto {
  @ApiProperty({ type: [PrecioPresentacionAdminDto] }) data!: PrecioPresentacionAdminDto[];
}
