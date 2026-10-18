import { ApiProperty } from '@nestjs/swagger';
import { EstadoGenerico, RolUsuario, type Usuario } from '@prisma/client';

/**
 * Public view of a user. Never includes password or any internal secret.
 */
export class UsuarioPublicoDto {
  @ApiProperty()
  id_usuario!: number;

  @ApiProperty()
  nombre!: string;

  @ApiProperty({ nullable: true })
  apellido!: string | null;

  @ApiProperty()
  email!: string;

  @ApiProperty({ nullable: true })
  telefono!: string | null;

  @ApiProperty({ enum: RolUsuario })
  rol!: RolUsuario;

  @ApiProperty({ enum: EstadoGenerico })
  estado!: EstadoGenerico;

  @ApiProperty()
  emailVerificado!: boolean;

  @ApiProperty()
  telefonoVerificado!: boolean;

  @ApiProperty()
  fechaRegistro!: Date;
}

export function toUsuarioPublico(usuario: Usuario): UsuarioPublicoDto {
  return {
    id_usuario: usuario.id_usuario,
    nombre: usuario.nombre,
    apellido: usuario.apellido,
    email: usuario.email,
    telefono: usuario.telefono,
    rol: usuario.rol,
    estado: usuario.estado,
    emailVerificado: usuario.emailVerificado,
    telefonoVerificado: usuario.telefonoVerificado,
    fechaRegistro: usuario.fechaRegistro,
  };
}
