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
    description: 'Precio por unidad física en la lista principal',
  })
  precioPrincipal!: string | null;
  @ApiPropertyOptional({ enum: EstadoGenerico, nullable: true })
  estadoPrecioPrincipal!: EstadoGenerico | null;
}

export class PresentacionRespuestaDto {
  @ApiProperty({ type: PresentacionAdminDto }) data!: PresentacionAdminDto;
}

export class PresentacionesRespuestaDto {
  @ApiProperty({ type: [PresentacionAdminDto] }) data!: PresentacionAdminDto[];
}
