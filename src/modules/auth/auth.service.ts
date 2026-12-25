import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { OAuth2Client, type TokenPayload } from 'google-auth-library';
import {
  EstadoGenerico,
  Prisma,
  ProveedorAuth,
  RolUsuario,
  type RefreshToken,
  type Usuario,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import { LoginDto } from './dto/login.dto.js';
import { RegisterDto } from './dto/register.dto.js';
import { ActualizarPerfilDto } from './dto/actualizar-perfil.dto.js';
import { toUsuarioPublico, UsuarioPublicoDto } from './dto/usuario-publico.dto.js';
import { normalizarEmail } from '../../common/utils/auth.helpers.js';
import { PasswordService } from './password.service.js';
import {
  DEFAULT_REFRESH_TTL_MS,
  durationToMs,
  formatRefreshToken,
  generateRefreshSecret,
  hashRefreshSecret,
  parseRefreshToken,
  REUSE_GRACE_MS,
  refreshSecretMatches,
} from './refresh-token.util.js';

interface AccessTokenPayload {
  sub: number;
  email: string;
  role: RolUsuario;
}

export interface AuthResult {
  usuario: UsuarioPublicoDto;
  accessToken: string;
  refreshToken: string;
}

export interface PerfilActualizado {
  usuario: UsuarioPublicoDto;
  accessToken: string;
}

const MENSAJE_CREDENCIALES = 'Credenciales inválidas';
const MENSAJE_DUPLICADO = 'El email o el teléfono ya están registrados';
const MENSAJE_GOOGLE_INVALIDO = 'No se pudo iniciar sesión con Google';
const MENSAJE_GOOGLE_NO_CONFIGURADO = 'Google Login no está configurado';
const MENSAJE_GOOGLE_EMAIL_NO_VERIFICADO = 'Google no confirmó este correo electrónico';

const googleClient = new OAuth2Client();

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly passwords: PasswordService,
    private readonly config: ConfigService,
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
        // Every CLIENTE owns exactly one cart from the moment it is created.
        // The cart service still ensures it lazily for older users.
        await tx.carrito.create({ data: { idUsuario: creado.id_usuario } });
        return creado;
      });

      return {
        usuario: toUsuarioPublico(usuario),
        accessToken: this.issueAccessToken(usuario),
        refreshToken: await this.createRefreshToken(usuario.id_usuario),
      };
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

    return {
      usuario: toUsuarioPublico(usuario),
      accessToken: this.issueAccessToken(usuario),
      refreshToken: await this.createRefreshToken(usuario.id_usuario),
    };
  }

  async loginGoogle(credential: string): Promise<AuthResult> {
    const clientId = this.config.get<string>('GOOGLE_CLIENT_ID');
    if (!clientId) {
      throw new ServiceUnavailableException(MENSAJE_GOOGLE_NO_CONFIGURADO);
    }

    let payload: TokenPayload | undefined;
    try {
      const ticket = await googleClient.verifyIdToken({ idToken: credential, audience: clientId });
      payload = ticket.getPayload();
    } catch {
      throw new UnauthorizedException(MENSAJE_GOOGLE_INVALIDO);
    }
    if (!payload?.sub || !payload.email) {
      throw new UnauthorizedException(MENSAJE_GOOGLE_INVALIDO);
    }

    const providerUserId = payload.sub;
    const cuenta = await this.prisma.authAccount.findUnique({
      where: {
        provider_providerUserId: { provider: ProveedorAuth.GOOGLE, providerUserId },
      },
      include: { usuario: true },
    });

    let usuario: Usuario;
    if (cuenta) {
      if (cuenta.usuario.estado !== EstadoGenerico.Activo) {
        throw new UnauthorizedException(MENSAJE_CREDENCIALES);
      }
      usuario = cuenta.usuario;
    } else {
      const email = normalizarEmail(payload.email);
      const existente = await this.prisma.usuario.findUnique({ where: { email } });
      if (existente) {
        if (existente.estado !== EstadoGenerico.Activo) {
          throw new UnauthorizedException(MENSAJE_CREDENCIALES);
        }
        if (payload.email_verified !== true) {
          throw new ForbiddenException(MENSAJE_GOOGLE_EMAIL_NO_VERIFICADO);
        }
        usuario = await this.prisma.$transaction(async (tx) => {
          await tx.authAccount.create({
            data: {
              idUsuario: existente.id_usuario,
              provider: ProveedorAuth.GOOGLE,
              providerUserId,
            },
          });
          return tx.usuario.update({
            where: { id_usuario: existente.id_usuario },
            data: { emailVerificado: true },
          });
        });
      } else {
        usuario = await this.prisma.$transaction(async (tx) => {
          const creado = await tx.usuario.create({
            data: {
              nombre: (payload.given_name || payload.name || 'Usuario').trim(),
              apellido: payload.family_name?.trim() || null,
              email,
              password: null,
              avatarUrl: payload.picture || null,
              rol: RolUsuario.CLIENTE,
              emailVerificado: payload.email_verified === true,
            },
          });
          await tx.authAccount.create({
            data: {
              idUsuario: creado.id_usuario,
              provider: ProveedorAuth.GOOGLE,
              providerUserId,
            },
          });
          await tx.carrito.create({ data: { idUsuario: creado.id_usuario } });
          return creado;
        });
      }
    }

    if (usuario.estado !== EstadoGenerico.Activo) {
      throw new UnauthorizedException(MENSAJE_CREDENCIALES);
    }

    return {
      usuario: toUsuarioPublico(usuario),
      accessToken: this.issueAccessToken(usuario),
      refreshToken: await this.createRefreshToken(usuario.id_usuario),
    };
  }

  async me(idUsuario: number): Promise<UsuarioPublicoDto> {
    const usuario = await this.prisma.usuario.findUnique({ where: { id_usuario: idUsuario } });
    if (!usuario || usuario.estado !== EstadoGenerico.Activo) {
      throw new UnauthorizedException(MENSAJE_CREDENCIALES);
    }
    return toUsuarioPublico(usuario);
  }

  /**
   * Updates only the profile fields the client is allowed to change. Email,
   * password, role, state and identifiers are intentionally not part of the
   * DTO. The refresh cookie is left untouched; a fresh access token is issued
   * so the frontend can keep its session in sync.
   */
  async actualizarPerfil(
    idUsuario: number,
    dto: ActualizarPerfilDto,
  ): Promise<PerfilActualizado> {
    if (dto.nombre === undefined && dto.apellido === undefined && dto.telefono === undefined) {
      throw new BadRequestException('Debe enviar al menos un campo para actualizar.');
    }

    const usuario = await this.prisma.usuario.findUnique({ where: { id_usuario: idUsuario } });
    if (!usuario || usuario.estado !== EstadoGenerico.Activo) {
      throw new UnauthorizedException(MENSAJE_CREDENCIALES);
    }

    const data: Prisma.UsuarioUpdateInput = {};
    if (dto.nombre !== undefined) {
      data.nombre = dto.nombre.trim();
    }
    if (dto.apellido !== undefined) {
      data.apellido = dto.apellido?.trim() || null;
    }

    if (dto.telefono !== undefined) {
      const telefono = dto.telefono;
      const existente = await this.prisma.usuario.findUnique({ where: { telefono } });
      if (existente && existente.id_usuario !== idUsuario) {
        throw new ConflictException('Este número de teléfono ya está registrado.');
      }
      if (telefono !== usuario.telefono) {
        data.telefono = telefono;
        data.telefonoVerificado = false;
      }
    }

    let actualizado = usuario;
    if (Object.keys(data).length > 0) {
      try {
        actualizado = await this.prisma.usuario.update({
          where: { id_usuario: idUsuario },
          data,
        });
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          throw new ConflictException('Este número de teléfono ya está registrado.');
        }
        throw error;
      }
    }

    return {
      usuario: toUsuarioPublico(actualizado),
      accessToken: this.issueAccessToken(actualizado),
    };
  }

  /**
   * Validates and rotates a refresh token. Returns null for any invalid state
   * (malformed, unknown, wrong secret, expired, revoked, inactive user) so the
   * controller can answer with a single generic 401 and clear the cookie.
   */
  async refresh(cookieValue: string | undefined): Promise<AuthResult | null> {
    const parsed = parseRefreshToken(cookieValue);
    if (!parsed) return null;

    const stored = await this.prisma.refreshToken.findUnique({ where: { id: parsed.id } });
    // Unknown id or wrong secret: constant-time compare, no family action.
    if (!stored || !refreshSecretMatches(parsed.secret, stored.tokenHash)) return null;

    const now = new Date();

    if (stored.revokedAt) {
      // Reuse beyond the grace window: assume theft and revoke the whole family.
      if (now.getTime() - stored.revokedAt.getTime() > REUSE_GRACE_MS) {
        await this.prisma.refreshToken.updateMany({
          where: { idUsuario: stored.idUsuario, revokedAt: null },
          data: { revokedAt: now },
        });
      }
      // Inside the window it is a legitimate double request: no rotation here.
      return null;
    }

    if (stored.expiresAt.getTime() <= now.getTime()) return null;

    return this.rotateRefreshToken(stored, now);
  }

  /** Idempotent: no-op when the token is missing, forged or already revoked. */
  async logout(cookieValue: string | undefined): Promise<void> {
    const parsed = parseRefreshToken(cookieValue);
    if (!parsed) return;

    const stored = await this.prisma.refreshToken.findUnique({ where: { id: parsed.id } });
    if (!stored || !refreshSecretMatches(parsed.secret, stored.tokenHash) || stored.revokedAt) {
      return;
    }

    await this.prisma.refreshToken.updateMany({
      where: { id: stored.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  private rotateRefreshToken(stored: RefreshToken, now: Date): Promise<AuthResult | null> {
    return this.prisma.$transaction(async (tx) => {
      // Atomic rotation: exactly one concurrent request can win the update.
      const rotado = await tx.refreshToken.updateMany({
        where: { id: stored.id, revokedAt: null },
        data: { revokedAt: now },
      });
      if (rotado.count !== 1) return null;

      // Re-read from the DB: status and role must reflect the current row.
      const usuario = await tx.usuario.findUnique({ where: { id_usuario: stored.idUsuario } });
      if (!usuario || usuario.estado !== EstadoGenerico.Activo) {
        // Deactivated or deleted account: revoke every live token of the user so
        // no sibling refresh survives. Commits with the transaction (no throw).
        await tx.refreshToken.updateMany({
          where: { idUsuario: stored.idUsuario, revokedAt: null },
          data: { revokedAt: now },
        });
        return null;
      }

      const secret = generateRefreshSecret();
      const creado = await tx.refreshToken.create({
        data: {
          idUsuario: usuario.id_usuario,
          tokenHash: hashRefreshSecret(secret),
          expiresAt: new Date(now.getTime() + this.refreshTtlMs()),
        },
      });

      return {
        usuario: toUsuarioPublico(usuario),
        accessToken: this.issueAccessToken(usuario),
        refreshToken: formatRefreshToken(creado.id, secret),
      };
    });
  }

  private async createRefreshToken(idUsuario: number): Promise<string> {
    const secret = generateRefreshSecret();
    const creado = await this.prisma.refreshToken.create({
      data: {
        idUsuario,
        // Only the SHA-256 of the secret is persisted; the raw secret lives in the cookie.
        tokenHash: hashRefreshSecret(secret),
        expiresAt: new Date(Date.now() + this.refreshTtlMs()),
      },
    });
    return formatRefreshToken(creado.id, secret);
  }

  private refreshTtlMs(): number {
    return durationToMs(this.config.get<string>('JWT_REFRESH_EXPIRES_IN'), DEFAULT_REFRESH_TTL_MS);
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
