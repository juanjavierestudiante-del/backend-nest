import { ApiProperty } from '@nestjs/swagger';
import { EstadoGenerico } from '@prisma/client';

export class ListaPrecioAdminDto {
  @ApiProperty() idListaPrecio!: number;
  @ApiProperty() idProducto!: number;
  @ApiProperty() nombre!: string;
  @ApiProperty() orden!: number;
  @ApiProperty({ enum: EstadoGenerico }) estado!: EstadoGenerico;
  @ApiProperty({ description: 'Indica si es la lista principal del producto' })
  esPrincipal!: boolean;
  @ApiProperty() fechaCreacion!: Date;
  @ApiProperty() fechaActualizacion!: Date;
}

export class ListaPrecioRespuestaDto {
  @ApiProperty({ type: ListaPrecioAdminDto }) data!: ListaPrecioAdminDto;
}

export class ListasPrecioRespuestaDto {
  @ApiProperty({ type: [ListaPrecioAdminDto] }) data!: ListaPrecioAdminDto[];
}
