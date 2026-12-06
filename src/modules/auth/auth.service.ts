import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  EstadoGenerico,
  EventoAcceso,
  Prisma,
  ProveedorAuth,
  RolUsuario,
  type RefreshToken,
  type Usuario,
} from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AccessLogService } from '../auditoria/access-log.service.js';
import { CaptchaService } from './captcha.service.js';
import { CuentaBloqueadaException } from './cuenta-bloqueada.exception.js';
import { LoginDto } from './dto/login.dto.js';
import { RegisterDto } from './dto/register.dto.js';
import { toUsuarioPublico, UsuarioPublicoDto } from './dto/usuario-publico.dto.js';
import { MailService } from './mail.service.js';
import { PasswordService } from './password.service.js';
import { PasswordStrengthService } from './password-strength.service.js';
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

export interface ContextoAuth {
  ip?: string;
  userAgent?: string;
}

const MENSAJE_CREDENCIALES = 'Credenciales inválidas';
const MENSAJE_DUPLICADO = 'El email o el teléfono ya están registrados';
const MENSAJE_RESET_INVALIDO = 'El enlace de recuperación no es válido o expiró';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly passwords: PasswordService,
    private readonly config: ConfigService,
    private readonly captcha: CaptchaService,
    private readonly strength: PasswordStrengthService,
    private readonly accessLog: AccessLogService,
    private readonly mail: MailService,
  ) {}

  async register(dto: RegisterDto, contexto: ContextoAuth = {}): Promise<AuthResult> {
    await this.captcha.verificar(dto.captchaToken, contexto.ip);
    this.strength.asegurarAceptable(dto.password);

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

      await this.accessLog.registrar({
        idUsuario: usuario.id_usuario,
        email: usuario.email,
        evento: EventoAcceso.INGRESO,
        ip: contexto.ip,
        userAgent: contexto.userAgent,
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

  async login(dto: LoginDto, contexto: ContextoAuth = {}): Promise<AuthResult> {
    await this.captcha.verificar(dto.captchaToken, contexto.ip);

    const usuario = await this.prisma.usuario.findUnique({ where: { email: dto.email } });

    if (usuario?.bloqueadoHasta && usuario.bloqueadoHasta.getTime() > Date.now()) {
      throw new CuentaBloqueadaException(usuario.bloqueadoHasta);
    }

    if (!usuario || !usuario.password) {
      // Equalize timing for unknown emails / Google-only accounts.
      await this.passwords.verify(await this.passwords.getDummyHash(), dto.password);
      await this.accessLog.registrar({
        email: dto.email,
        evento: EventoAcceso.INTENTO_FALLIDO,
        ip: contexto.ip,
        userAgent: contexto.userAgent,
      });
      throw new UnauthorizedException(MENSAJE_CREDENCIALES);
    }

    const passwordValido = await this.passwords.verify(usuario.password, dto.password);
    if (!passwordValido || usuario.estado !== EstadoGenerico.Activo) {
      await this.registrarFallo(usuario, contexto);
    }

    if (usuario.intentosFallidos > 0 || usuario.bloqueadoHasta !== null) {
      await this.prisma.usuario.update({
        where: { id_usuario: usuario.id_usuario },
        data: { intentosFallidos: 0, bloqueadoHasta: null },
      });
    }

    await this.accessLog.registrar({
      idUsuario: usuario.id_usuario,
      email: usuario.email,
      evento: EventoAcceso.INGRESO,
      ip: contexto.ip,
      userAgent: contexto.userAgent,
    });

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
   * Validates and rotates a refresh token. Returns null for any invalid state
   * (malformed, unknown, wrong secret, expired, revoked, inactive or locked
   * user) so the controller can answer with a single generic 401 and clear the
   * cookie.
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
  async logout(cookieValue: string | undefined, contexto: ContextoAuth = {}): Promise<void> {
    const parsed = parseRefreshToken(cookieValue);
    if (!parsed) return;

    const stored = await this.prisma.refreshToken.findUnique({ where: { id: parsed.id } });
    if (!stored || !refreshSecretMatches(parsed.secret, stored.tokenHash) || stored.revokedAt) {
      return;
    }

    const usuario = await this.prisma.usuario.findUnique({
      where: { id_usuario: stored.idUsuario },
      select: { email: true },
    });

    await this.prisma.refreshToken.updateMany({
      where: { id: stored.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });

    await this.accessLog.registrar({
      idUsuario: stored.idUsuario,
      email: usuario?.email ?? null,
      evento: EventoAcceso.SALIDA,
      ip: contexto.ip,
      userAgent: contexto.userAgent,
    });
  }

  /**
   * Always resolves, even for unknown emails: the endpoint must not reveal
   * whether an account exists. If the user exists, a single-use token is
   * stored hashed and the link is sent by email.
   */
  async forgotPassword(email: string): Promise<void> {
    const usuario = await this.prisma.usuario.findUnique({ where: { email } });
    if (!usuario || !usuario.password || usuario.estado !== EstadoGenerico.Activo) return;

    const token = randomBytes(32).toString('base64url');
    const tokenHash = hashResetToken(token);
    const expiresAt = new Date(Date.now() + this.resetTtlMs());
    const ahora = new Date();

    await this.prisma.$transaction(async (tx) => {
      await tx.passwordResetToken.updateMany({
        where: { idUsuario: usuario.id_usuario, usedAt: null },
        data: { usedAt: ahora },
      });
      await tx.passwordResetToken.create({
        data: {
          idUsuario: usuario.id_usuario,
          tokenHash,
          expiresAt,
        },
      });
    });

    try {
      await this.mail.enviarRecuperacion({
        to: usuario.email,
        nombre: usuario.nombre,
        token,
        expiraEnMinutos: this.resetTtlMinutos(),
      });
    } catch (error) {
      this.logger.warn(
        `No se pudo enviar el correo de recuperación a ${usuario.email}: ${(error as Error).message}`,
      );
    }
  }

  async resetPassword(token: string, password: string): Promise<void> {
    this.strength.asegurarAceptable(password);

    const registro = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash: hashResetToken(token) },
      include: { usuario: true },
    });

    if (
      !registro ||
      registro.usedAt !== null ||
      registro.expiresAt.getTime() <= Date.now() ||
      registro.usuario.estado !== EstadoGenerico.Activo
    ) {
      throw new BadRequestException(MENSAJE_RESET_INVALIDO);
    }

    const passwordHash = await this.passwords.hash(password);
    const ahora = new Date();

    await this.prisma.$transaction(async (tx) => {
      await tx.usuario.update({
        where: { id_usuario: registro.idUsuario },
        data: {
          password: passwordHash,
          intentosFallidos: 0,
          bloqueadoHasta: null,
        },
      });
      await tx.passwordResetToken.updateMany({
        where: { idUsuario: registro.idUsuario, usedAt: null },
        data: { usedAt: ahora },
      });
      await tx.refreshToken.updateMany({
        where: { idUsuario: registro.idUsuario, revokedAt: null },
        data: { revokedAt: ahora },
      });
    });
  }

  private async registrarFallo(usuario: Usuario, contexto: ContextoAuth): Promise<never> {
    const actualizado = await this.prisma.usuario.update({
      where: { id_usuario: usuario.id_usuario },
      data: { intentosFallidos: { increment: 1 } },
      select: { intentosFallidos: true },
    });

    if (actualizado.intentosFallidos >= this.maxIntentos()) {
      const bloqueadoHasta = new Date(Date.now() + this.bloqueoMs());
      await this.prisma.usuario.update({
        where: { id_usuario: usuario.id_usuario },
        data: { intentosFallidos: 0, bloqueadoHasta },
      });
      await this.accessLog.registrar({
        idUsuario: usuario.id_usuario,
        email: usuario.email,
        evento: EventoAcceso.BLOQUEO,
        ip: contexto.ip,
        userAgent: contexto.userAgent,
      });
      throw new CuentaBloqueadaException(bloqueadoHasta);
    }

    await this.accessLog.registrar({
      idUsuario: usuario.id_usuario,
      email: usuario.email,
      evento: EventoAcceso.INTENTO_FALLIDO,
      ip: contexto.ip,
      userAgent: contexto.userAgent,
    });
    throw new UnauthorizedException(MENSAJE_CREDENCIALES);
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
      if (
        !usuario ||
        usuario.estado !== EstadoGenerico.Activo ||
        (usuario.bloqueadoHasta !== null && usuario.bloqueadoHasta.getTime() > now.getTime())
      ) {
        // Deactivated, deleted or locked account: revoke every live token of
        // the user so no sibling refresh survives. Commits with the
        // transaction (no throw).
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

  private maxIntentos(): number {
    return this.enteroPositivo(this.config.get<string | number>('LOGIN_MAX_ATTEMPTS'), 3);
  }

  private bloqueoMs(): number {
    return this.enteroPositivo(this.config.get<string | number>('LOGIN_LOCK_MINUTES'), 15) * 60_000;
  }

  private resetTtlMinutos(): number {
    return this.enteroPositivo(
      this.config.get<string | number>('PASSWORD_RESET_TTL_MINUTES'),
      30,
    );
  }

  private resetTtlMs(): number {
    return this.resetTtlMinutos() * 60_000;
  }

  private enteroPositivo(valor: unknown, porDefecto: number): number {
    if (valor === undefined || valor === null || valor === '') return porDefecto;
    const numero = Number(valor);
    return Number.isFinite(numero) && numero > 0 ? Math.floor(numero) : porDefecto;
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

function hashResetToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function isUniqueConstraintError(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    return error.code === 'P2002';
  }
  return (
    typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'P2002'
  );
}
