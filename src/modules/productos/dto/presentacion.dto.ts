import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { EstadoGenerico } from '@prisma/client';

export class PresentacionAdminDto {
  @ApiProperty() idPresentacion!: number;
  @ApiProperty() idProducto!: number;
  @ApiProperty() nombre!: string;
  @ApiProperty() unidadesReferencia!: number;
  @ApiProperty() salto!: number;
  @ApiProperty() minimo!: number;
  @ApiProperty() principal!: boolean;
  @ApiProperty() orden!: number;
  @ApiProperty({ enum: EstadoGenerico }) estado!: EstadoGenerico;
  @ApiProperty() fechaCreacion!: Date;
  @ApiProperty() fechaActualizacion!: Date;
  @ApiPropertyOptional({ nullable: true }) idPrecioPrincipal!: number | null;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '12.5000',
    description: 'Precio unitario de referencia en la lista principal (derivado del comercial)',
  })
  precioPrincipal!: string | null;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '8.0000',
    description: 'Precio comercial en la lista principal (fuente de verdad)',
  })
  precioComercialPrincipal!: string | null;
  @ApiPropertyOptional({ enum: EstadoGenerico, nullable: true })
  estadoPrecioPrincipal!: EstadoGenerico | null;
}

export class PresentacionRespuestaDto {
  @ApiProperty({ type: PresentacionAdminDto }) data!: PresentacionAdminDto;
}

export class PresentacionesRespuestaDto {
  @ApiProperty({ type: [PresentacionAdminDto] }) data!: PresentacionAdminDto[];
}
