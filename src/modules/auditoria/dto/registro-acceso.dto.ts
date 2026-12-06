import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { EventoAcceso } from '@prisma/client';
import { PaginacionMetaDto } from '../../../common/dto/paginacion.dto.js';

export class UsuarioAccesoDto {
  @ApiProperty() id_usuario!: number;
  @ApiProperty() nombre!: string;
  @ApiProperty({ nullable: true }) apellido!: string | null;
}

export class RegistroAccesoDto {
  @ApiProperty() idRegistro!: number;
  @ApiProperty({ nullable: true }) idUsuario!: number | null;
  @ApiProperty({ nullable: true }) email!: string | null;
  @ApiProperty({ enum: EventoAcceso }) evento!: EventoAcceso;
  @ApiProperty({ nullable: true }) ip!: string | null;
  @ApiProperty({ nullable: true }) navegador!: string | null;
  @ApiProperty() fecha!: Date;
  @ApiPropertyOptional({ type: UsuarioAccesoDto, nullable: true })
  usuario?: UsuarioAccesoDto | null;
}

export class AccesosPaginadosDto {
  @ApiProperty({ type: [RegistroAccesoDto] }) data!: RegistroAccesoDto[];
  @ApiProperty({ type: PaginacionMetaDto }) meta!: PaginacionMetaDto;
}
