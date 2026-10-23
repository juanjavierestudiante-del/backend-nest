import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class ConfiguracionEntregaDto {
  @ApiProperty() id!: number;
  @ApiProperty() deliveryHabilitado!: boolean;
  @ApiProperty({ type: String }) montoMinimoDelivery!: string;
  @ApiPropertyOptional({ nullable: true, type: String }) mensajeDelivery!: string | null;
}

export class ConfiguracionEntregaRespuestaDto {
  @ApiProperty({ type: ConfiguracionEntregaDto }) data!: ConfiguracionEntregaDto;
}
