import { ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { EstadoGenerico, Prisma, ProveedorAuth, RolUsuario, type Usuario } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import { LoginDto } from './dto/login.dto.js';
import { RegisterDto } from './dto/register.dto.js';
import { toUsuarioPublico, UsuarioPublicoDto } from './dto/usuario-publico.dto.js';
import { PasswordService } from './password.service.js';

interface AccessTokenPayload {
  sub: number;
  email: string;
  role: RolUsuario;
}

export interface AuthResult {
  usuario: UsuarioPublicoDto;
  accessToken: string;
}

const MENSAJE_CREDENCIALES = 'Credenciales inválidas';
const MENSAJE_DUPLICADO = 'El email o el teléfono ya están registrados';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly passwords: PasswordService,
  ) {}

  async register(dto: RegisterDto): Promise<AuthResult> {
    const email = dto.email;
    const telefono = dto.telefono;

    const [porEmail, porTelefono] = await Promise.all([
      this.prisma.usuario.findUnique({ where: { email } }),
      this.prisma.usuario.findUnique({ where: { telefono } }),
    ]);
    if (porEmail || porTelefono) {
      throw new ConflictException(MENSAJE_DUPLICADO);
    }

    const passwordHash = await this.passwords.hash(dto.password);

    try {
      const usuario = await this.prisma.$transaction(async (tx) => {
        // Role is always forced to CLIENTE: any role sent by the client is ignored.
        const creado = await tx.usuario.create({
          data: {
            nombre: dto.nombre.trim(),
            apellido: dto.apellido?.trim() || null,
            email,
            telefono,
            password: passwordHash,
            rol: RolUsuario.CLIENTE,
          },
        });
        await tx.authAccount.create({
          data: {
            idUsuario: creado.id_usuario,
            provider: ProveedorAuth.LOCAL,
            providerUserId: String(creado.id_usuario),
          },
        });
        return creado;
      });

      return { usuario: toUsuarioPublico(usuario), accessToken: this.issueAccessToken(usuario) };
    } catch (error) {
      // Race-safe: unique constraints on email/telefono may trip at commit time.
      if (isUniqueConstraintError(error)) {
        throw new ConflictException(MENSAJE_DUPLICADO);
      }
      throw error;
    }
  }

  async login(dto: LoginDto): Promise<AuthResult> {
    const usuario = await this.prisma.usuario.findUnique({ where: { email: dto.email } });

    if (!usuario || !usuario.password) {
      // Equalize timing for unknown emails / Google-only accounts.
      await this.passwords.verify(await this.passwords.getDummyHash(), dto.password);
      throw new UnauthorizedException(MENSAJE_CREDENCIALES);
    }

    const passwordValido = await this.passwords.verify(usuario.password, dto.password);
    if (!passwordValido || usuario.estado !== EstadoGenerico.Activo) {
      throw new UnauthorizedException(MENSAJE_CREDENCIALES);
    }

    return { usuario: toUsuarioPublico(usuario), accessToken: this.issueAccessToken(usuario) };
  }

  async me(idUsuario: number): Promise<UsuarioPublicoDto> {
    const usuario = await this.prisma.usuario.findUnique({ where: { id_usuario: idUsuario } });
    if (!usuario || usuario.estado !== EstadoGenerico.Activo) {
      throw new UnauthorizedException(MENSAJE_CREDENCIALES);
    }
    return toUsuarioPublico(usuario);
  }

  private issueAccessToken(usuario: Usuario): string {
    const payload: AccessTokenPayload = {
      sub: usuario.id_usuario,
      email: usuario.email,
      role: usuario.rol,
    };
    return this.jwt.sign(payload);
  }
}

function isUniqueConstraintError(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    return error.code === 'P2002';
  }
  return (
    typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'P2002'
  );
}
