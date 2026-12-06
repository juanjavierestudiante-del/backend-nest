import {
  BadRequestException,
  ConflictException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { createHash } from 'node:crypto';
import {
  EstadoGenerico,
  EventoAcceso,
  ProveedorAuth,
  RolUsuario,
  type RefreshToken,
  type Usuario,
} from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { AccessLogService } from '../auditoria/access-log.service.js';
import { AuthService } from './auth.service.js';
import type { CaptchaService } from './captcha.service.js';
import { CuentaBloqueadaException } from './cuenta-bloqueada.exception.js';
import { LoginDto } from './dto/login.dto.js';
import { RegisterDto } from './dto/register.dto.js';
import type { MailService } from './mail.service.js';
import { PasswordService } from './password.service.js';
import { PasswordStrengthService } from './password-strength.service.js';
import { formatRefreshToken, hashRefreshSecret } from './refresh-token.util.js';

type CreateArgs = { data: Record<string, unknown> };

interface PrismaMock {
  usuario: { findUnique: jest.Mock; create: jest.Mock; update: jest.Mock };
  authAccount: { create: jest.Mock };
  carrito: { create: jest.Mock };
  refreshToken: { findUnique: jest.Mock; create: jest.Mock; updateMany: jest.Mock };
  passwordResetToken: { findUnique: jest.Mock; create: jest.Mock; updateMany: jest.Mock };
  $transaction: jest.Mock;
}

function makeUsuario(overrides: Partial<Usuario> = {}): Usuario {
  return {
    id_usuario: 1,
    nombre: 'Ana',
    apellido: 'Perez',
    email: 'ana@example.com',
    telefono: '+59170012345',
    password: null,
    avatarUrl: null,
    rol: RolUsuario.CLIENTE,
    estado: EstadoGenerico.Activo,
    emailVerificado: false,
    telefonoVerificado: false,
    intentosFallidos: 0,
    bloqueadoHasta: null,
    fechaRegistro: new Date('2026-01-01T00:00:00.000Z'),
    fechaActualizacion: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

function makePrismaMock(): PrismaMock {
  const prisma: PrismaMock = {
    usuario: { findUnique: jest.fn(), create: jest.fn(), update: jest.fn() },
    authAccount: { create: jest.fn() },
    carrito: { create: jest.fn() },
    refreshToken: { findUnique: jest.fn(), create: jest.fn(), updateMany: jest.fn() },
    passwordResetToken: { findUnique: jest.fn(), create: jest.fn(), updateMany: jest.fn() },
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation((cb: (tx: PrismaMock) => unknown) => cb(prisma));
  prisma.carrito.create.mockResolvedValue({ idCarrito: 1, idUsuario: 1 });
  prisma.refreshToken.create.mockResolvedValue(makeRefreshToken({ id: 100 }));
  prisma.usuario.update.mockResolvedValue({ intentosFallidos: 1 });
  return prisma;
}

function makeRefreshToken(overrides: Partial<RefreshToken> = {}): RefreshToken {
  return {
    id: 100,
    idUsuario: 1,
    tokenHash: 'hash',
    expiresAt: new Date(Date.now() + 60_000),
    revokedAt: null,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

const REFRESH_SECRET = 'known-secret-0123456789';

function storedRefreshToken(overrides: Partial<RefreshToken> = {}): RefreshToken {
  return makeRefreshToken({
    id: 10,
    idUsuario: 1,
    tokenHash: hashRefreshSecret(REFRESH_SECRET),
    expiresAt: new Date(Date.now() + 60_000),
    revokedAt: null,
    ...overrides,
  });
}

function cookieFor(id: number, secret: string = REFRESH_SECRET): string {
  return formatRefreshToken(id, secret);
}

function setup() {
  const prisma = makePrismaMock();
  const passwords = new PasswordService();
  const jwt = { sign: jest.fn().mockReturnValue('access-token') };
  const config = { get: jest.fn().mockReturnValue(undefined) };
  const captcha = { verificar: jest.fn().mockResolvedValue(undefined) };
  const accessLog = { registrar: jest.fn().mockResolvedValue(undefined) };
  const mail = { enviarRecuperacion: jest.fn().mockResolvedValue(undefined) };
  const service = new AuthService(
    prisma as unknown as PrismaService,
    jwt as unknown as JwtService,
    passwords,
    config as unknown as ConfigService,
    captcha as unknown as CaptchaService,
    new PasswordStrengthService(),
    accessLog as unknown as AccessLogService,
    mail as unknown as MailService,
  );
  return { service, prisma, passwords, jwt, captcha, accessLog, mail };
}

function registerDto(overrides: Partial<RegisterDto> = {}): RegisterDto {
  return {
    nombre: 'Ana',
    apellido: 'Perez',
    email: 'ana@example.com',
    telefono: '+59170012345',
    password: 'Password1',
    ...overrides,
  };
}

const loginDto: LoginDto = { email: 'ana@example.com', password: 'Password1' };

describe('AuthService', () => {
  describe('register', () => {
    it('hashes the password with Argon2 and creates a LOCAL auth account', async () => {
      const { service, prisma, passwords } = setup();
      prisma.usuario.findUnique.mockResolvedValue(null);
      prisma.usuario.create.mockImplementation((args: CreateArgs) =>
        Promise.resolve(makeUsuario({ ...(args.data as Partial<Usuario>), id_usuario: 7 })),
      );
      prisma.authAccount.create.mockResolvedValue({});

      const result = await service.register(registerDto());

      const createArgs = prisma.usuario.create.mock.calls[0][0] as CreateArgs;
      const stored = createArgs.data.password as string;
      expect(stored).not.toBe('Password1');
      expect(stored.startsWith('$argon2id$')).toBe(true);
      await expect(passwords.verify(stored, 'Password1')).resolves.toBe(true);
      expect(createArgs.data.rol).toBe(RolUsuario.CLIENTE);
      expect(prisma.authAccount.create).toHaveBeenCalledWith({
        data: { idUsuario: 7, provider: ProveedorAuth.LOCAL, providerUserId: '7' },
      });
      // The cart belongs to the same registration transaction.
      expect(prisma.carrito.create).toHaveBeenCalledWith({ data: { idUsuario: 7 } });
      expect(result.accessToken).toBe('access-token');
      expect(result.usuario).not.toHaveProperty('password');
    });

    it('forces the CLIENTE role even when another role is sent', async () => {
      const { service, prisma } = setup();
      prisma.usuario.findUnique.mockResolvedValue(null);
      prisma.usuario.create.mockImplementation((args: CreateArgs) =>
        Promise.resolve(makeUsuario({ ...(args.data as Partial<Usuario>), id_usuario: 7 })),
      );
      prisma.authAccount.create.mockResolvedValue({});

      await service.register({ ...registerDto(), rol: 'ADMIN' } as RegisterDto);

      const createArgs = prisma.usuario.create.mock.calls[0][0] as CreateArgs;
      expect(createArgs.data.rol).toBe(RolUsuario.CLIENTE);
    });

    it('returns 409 when the email already exists', async () => {
      const { service, prisma } = setup();
      prisma.usuario.findUnique.mockResolvedValueOnce(makeUsuario()).mockResolvedValue(null);

      await expect(service.register(registerDto())).rejects.toBeInstanceOf(ConflictException);
    });

    it('returns 409 when the phone already exists', async () => {
      const { service, prisma } = setup();
      prisma.usuario.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(makeUsuario());

      await expect(service.register(registerDto())).rejects.toBeInstanceOf(ConflictException);
    });

    it('returns 409 on a P2002 race condition', async () => {
      const { service, prisma } = setup();
      prisma.usuario.findUnique.mockResolvedValue(null);
      prisma.usuario.create.mockRejectedValue(
        Object.assign(new Error('Unique constraint failed'), { code: 'P2002' }),
      );

      await expect(service.register(registerDto())).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('login', () => {
    it('runs a dummy verify when the email is unknown', async () => {
      const { service, prisma, passwords } = setup();
      prisma.usuario.findUnique.mockResolvedValue(null);
      const getDummy = jest.spyOn(passwords, 'getDummyHash').mockResolvedValue('dummy-hash');
      const verify = jest.spyOn(passwords, 'verify').mockResolvedValue(false);

      await expect(service.login(loginDto)).rejects.toBeInstanceOf(UnauthorizedException);

      expect(getDummy).toHaveBeenCalledTimes(1);
      expect(verify).toHaveBeenCalledWith('dummy-hash', 'Password1');
    });

    it('rejects a wrong password', async () => {
      const { service, prisma, passwords } = setup();
      prisma.usuario.findUnique.mockResolvedValue(makeUsuario({ password: '$argon2id$stored' }));
      jest.spyOn(passwords, 'verify').mockResolvedValue(false);

      await expect(service.login(loginDto)).rejects.toThrow('Credenciales inválidas');
    });

    it('rejects an Inactivo user even with the right password', async () => {
      const { service, prisma, passwords } = setup();
      prisma.usuario.findUnique.mockResolvedValue(
        makeUsuario({ password: '$argon2id$stored', estado: EstadoGenerico.Inactivo }),
      );
      jest.spyOn(passwords, 'verify').mockResolvedValue(true);

      await expect(service.login(loginDto)).rejects.toThrow('Credenciales inválidas');
    });

    it('uses the same generic message for every failure case', async () => {
      const mensajes: string[] = [];

      const unknownEmail = setup();
      unknownEmail.prisma.usuario.findUnique.mockResolvedValue(null);
      jest.spyOn(unknownEmail.passwords, 'getDummyHash').mockResolvedValue('dummy');
      jest.spyOn(unknownEmail.passwords, 'verify').mockResolvedValue(false);
      mensajes.push(await errorMessage(unknownEmail.service.login(loginDto)));

      const wrongPassword = setup();
      wrongPassword.prisma.usuario.findUnique.mockResolvedValue(
        makeUsuario({ password: '$argon2id$stored' }),
      );
      jest.spyOn(wrongPassword.passwords, 'verify').mockResolvedValue(false);
      mensajes.push(await errorMessage(wrongPassword.service.login(loginDto)));

      const inactive = setup();
      inactive.prisma.usuario.findUnique.mockResolvedValue(
        makeUsuario({ password: '$argon2id$stored', estado: EstadoGenerico.Inactivo }),
      );
      jest.spyOn(inactive.passwords, 'verify').mockResolvedValue(true);
      mensajes.push(await errorMessage(inactive.service.login(loginDto)));

      expect(mensajes).toEqual([
        'Credenciales inválidas',
        'Credenciales inválidas',
        'Credenciales inválidas',
      ]);
    });

    it('logs in with a real Argon2 hash and never leaks the password', async () => {
      const { service, prisma, passwords } = setup();
      const hash = await passwords.hash('Password1');
      prisma.usuario.findUnique.mockResolvedValue(makeUsuario({ password: hash }));

      const result = await service.login(loginDto);

      expect(result.accessToken).toBe('access-token');
      expect(result.usuario).not.toHaveProperty('password');
      expect(JSON.stringify(result.usuario)).not.toContain(hash);
      expect(JSON.stringify(result.usuario)).not.toContain('Password1');
    });

    it('does not touch the database when the CAPTCHA is rejected', async () => {
      const { service, prisma, captcha } = setup();
      captcha.verificar.mockRejectedValue(new BadRequestException('CAPTCHA inválido'));

      await expect(service.login(loginDto)).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.usuario.findUnique).not.toHaveBeenCalled();
    });

    it('locks the account on the third failed attempt', async () => {
      const { service, prisma, passwords, accessLog } = setup();
      prisma.usuario.findUnique.mockResolvedValue(
        makeUsuario({ password: '$argon2id$stored', intentosFallidos: 2 }),
      );
      jest.spyOn(passwords, 'verify').mockResolvedValue(false);
      prisma.usuario.update.mockResolvedValueOnce({ intentosFallidos: 3 });

      await expect(service.login(loginDto)).rejects.toBeInstanceOf(CuentaBloqueadaException);

      expect(prisma.usuario.update).toHaveBeenNthCalledWith(1, {
        where: { id_usuario: 1 },
        data: { intentosFallidos: { increment: 1 } },
        select: { intentosFallidos: true },
      });
      expect(prisma.usuario.update).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          where: { id_usuario: 1 },
          data: expect.objectContaining({ intentosFallidos: 0, bloqueadoHasta: expect.any(Date) }),
        }),
      );
      expect(accessLog.registrar).toHaveBeenCalledWith(
        expect.objectContaining({ evento: EventoAcceso.BLOQUEO }),
      );
    });

    it('rejects a login while the lock is still active, without verifying the password', async () => {
      const { service, prisma, passwords } = setup();
      prisma.usuario.findUnique.mockResolvedValue(
        makeUsuario({
          password: '$argon2id$stored',
          bloqueadoHasta: new Date(Date.now() + 60_000),
        }),
      );
      const verify = jest.spyOn(passwords, 'verify');

      await expect(service.login(loginDto)).rejects.toBeInstanceOf(CuentaBloqueadaException);
      expect(verify).not.toHaveBeenCalled();
    });

    it('resets the failed-attempt counter after a successful login', async () => {
      const { service, prisma, passwords } = setup();
      const hash = await passwords.hash('Password1');
      prisma.usuario.findUnique.mockResolvedValue(
        makeUsuario({
          password: hash,
          intentosFallidos: 2,
          bloqueadoHasta: new Date(Date.now() - 1_000),
        }),
      );

      await service.login(loginDto);

      expect(prisma.usuario.update).toHaveBeenCalledWith({
        where: { id_usuario: 1 },
        data: { intentosFallidos: 0, bloqueadoHasta: null },
      });
    });
  });

  describe('me', () => {
    it('returns the public user and never the password', async () => {
      const { service, prisma } = setup();
      prisma.usuario.findUnique.mockResolvedValue(makeUsuario());

      const usuario = await service.me(1);

      expect(usuario.email).toBe('ana@example.com');
      expect(usuario).not.toHaveProperty('password');
    });

    it('rejects an Inactivo user', async () => {
      const { service, prisma } = setup();
      prisma.usuario.findUnique.mockResolvedValue(
        makeUsuario({ estado: EstadoGenerico.Inactivo }),
      );

      await expect(service.me(1)).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('rejects an unknown user', async () => {
      const { service, prisma } = setup();
      prisma.usuario.findUnique.mockResolvedValue(null);

      await expect(service.me(999)).rejects.toBeInstanceOf(UnauthorizedException);
    });
  });

  describe('refresh', () => {
    it('rotates a valid token and returns a new pair', async () => {
      const { service, prisma, jwt } = setup();
      prisma.refreshToken.findUnique.mockResolvedValue(storedRefreshToken());
      prisma.refreshToken.updateMany.mockResolvedValue({ count: 1 });
      prisma.usuario.findUnique.mockResolvedValue(makeUsuario());
      prisma.refreshToken.create.mockResolvedValue(makeRefreshToken({ id: 200 }));

      const result = await service.refresh(cookieFor(10));

      expect(result?.accessToken).toBe('access-token');
      expect(result?.refreshToken.startsWith('200.')).toBe(true);
      expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
        where: { id: 10, revokedAt: null },
        data: { revokedAt: expect.any(Date) },
      });
      expect(jwt.sign).toHaveBeenCalledWith(
        expect.objectContaining({ sub: 1, role: RolUsuario.CLIENTE }),
      );
    });

    it('does not issue a token when it loses the rotation race', async () => {
      const { service, prisma } = setup();
      prisma.refreshToken.findUnique.mockResolvedValue(storedRefreshToken());
      prisma.refreshToken.updateMany.mockResolvedValue({ count: 0 });

      expect(await service.refresh(cookieFor(10))).toBeNull();
      expect(prisma.refreshToken.create).not.toHaveBeenCalled();
    });

    it('revokes the whole family when a revoked token is reused after the grace window', async () => {
      const { service, prisma } = setup();
      prisma.refreshToken.findUnique.mockResolvedValue(
        storedRefreshToken({ revokedAt: new Date(Date.now() - 20_000) }),
      );

      expect(await service.refresh(cookieFor(10))).toBeNull();
      expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
        where: { idUsuario: 1, revokedAt: null },
        data: { revokedAt: expect.any(Date) },
      });
      // The family wipe runs outside any transaction, so a later throw cannot roll it back.
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('does not revoke the family for a double request inside the grace window', async () => {
      const { service, prisma } = setup();
      prisma.refreshToken.findUnique.mockResolvedValue(
        storedRefreshToken({ revokedAt: new Date(Date.now() - 5_000) }),
      );

      expect(await service.refresh(cookieFor(10))).toBeNull();
      expect(prisma.refreshToken.updateMany).not.toHaveBeenCalled();
    });

    it('returns null for a wrong secret without touching the family', async () => {
      const { service, prisma } = setup();
      prisma.refreshToken.findUnique.mockResolvedValue(storedRefreshToken());

      expect(await service.refresh(cookieFor(10, 'wrong-secret'))).toBeNull();
      expect(prisma.refreshToken.updateMany).not.toHaveBeenCalled();
    });

    it('returns null for a malformed cookie without hitting the database', async () => {
      const { service, prisma } = setup();

      expect(await service.refresh('garbage')).toBeNull();
      expect(prisma.refreshToken.findUnique).not.toHaveBeenCalled();
    });

    it('returns null for an unknown id', async () => {
      const { service, prisma } = setup();
      prisma.refreshToken.findUnique.mockResolvedValue(null);

      expect(await service.refresh(cookieFor(999))).toBeNull();
    });

    it('returns null for an expired token', async () => {
      const { service, prisma } = setup();
      prisma.refreshToken.findUnique.mockResolvedValue(
        storedRefreshToken({ expiresAt: new Date(Date.now() - 1_000) }),
      );

      expect(await service.refresh(cookieFor(10))).toBeNull();
      expect(prisma.refreshToken.updateMany).not.toHaveBeenCalled();
    });

    it('refuses to refresh when the user is Inactivo and revokes the whole family', async () => {
      const { service, prisma } = setup();
      prisma.refreshToken.findUnique.mockResolvedValue(storedRefreshToken());
      prisma.refreshToken.updateMany.mockResolvedValue({ count: 1 });
      prisma.usuario.findUnique.mockResolvedValue(
        makeUsuario({ estado: EstadoGenerico.Inactivo }),
      );

      expect(await service.refresh(cookieFor(10))).toBeNull();
      expect(prisma.refreshToken.create).not.toHaveBeenCalled();
      // Family wipe (by user) runs inside the transaction and is committed on return.
      expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
        where: { idUsuario: 1, revokedAt: null },
        data: { revokedAt: expect.any(Date) },
      });
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });

    it('revokes the whole family when the user no longer exists', async () => {
      const { service, prisma } = setup();
      prisma.refreshToken.findUnique.mockResolvedValue(storedRefreshToken());
      prisma.refreshToken.updateMany.mockResolvedValue({ count: 1 });
      prisma.usuario.findUnique.mockResolvedValue(null);

      expect(await service.refresh(cookieFor(10))).toBeNull();
      expect(prisma.refreshToken.create).not.toHaveBeenCalled();
      expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
        where: { idUsuario: 1, revokedAt: null },
        data: { revokedAt: expect.any(Date) },
      });
    });

    it('reflects the current role from the database in the new access token', async () => {
      const { service, prisma, jwt } = setup();
      prisma.refreshToken.findUnique.mockResolvedValue(storedRefreshToken());
      prisma.refreshToken.updateMany.mockResolvedValue({ count: 1 });
      prisma.usuario.findUnique.mockResolvedValue(makeUsuario({ rol: RolUsuario.EMPLEADO }));
      prisma.refreshToken.create.mockResolvedValue(makeRefreshToken({ id: 200 }));

      await service.refresh(cookieFor(10));

      expect(jwt.sign).toHaveBeenCalledWith(
        expect.objectContaining({ role: RolUsuario.EMPLEADO }),
      );
    });

    it('never exposes the stored token hash', async () => {
      const { service, prisma } = setup();
      const stored = storedRefreshToken();
      prisma.refreshToken.findUnique.mockResolvedValue(stored);
      prisma.refreshToken.updateMany.mockResolvedValue({ count: 1 });
      prisma.usuario.findUnique.mockResolvedValue(makeUsuario());
      prisma.refreshToken.create.mockResolvedValue(makeRefreshToken({ id: 200 }));

      const result = await service.refresh(cookieFor(10));

      expect(JSON.stringify(result)).not.toContain(stored.tokenHash);
    });
  });

  describe('password recovery', () => {
    it('stores a hashed token and sends the recovery link', async () => {
      const { service, prisma, mail } = setup();
      prisma.usuario.findUnique.mockResolvedValue(
        makeUsuario({ password: '$argon2id$stored' }),
      );

      await service.forgotPassword('ana@example.com');

      const enviado = mail.enviarRecuperacion.mock.calls[0][0] as { token: string; to: string };
      const expectedHash = createHash('sha256').update(enviado.token).digest('hex');
      expect(enviado.to).toBe('ana@example.com');
      expect(prisma.passwordResetToken.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          idUsuario: 1,
          tokenHash: expectedHash,
          expiresAt: expect.any(Date),
        }),
      });
    });

    it('does not reveal whether the email exists', async () => {
      const { service, prisma, mail } = setup();
      prisma.usuario.findUnique.mockResolvedValue(null);

      await expect(service.forgotPassword('nadie@example.com')).resolves.toBeUndefined();
      expect(prisma.passwordResetToken.create).not.toHaveBeenCalled();
      expect(mail.enviarRecuperacion).not.toHaveBeenCalled();
    });

    it('rejects an expired reset token', async () => {
      const { service, prisma } = setup();
      prisma.passwordResetToken.findUnique.mockResolvedValue({
        idToken: 1,
        idUsuario: 1,
        tokenHash: 'hash',
        expiresAt: new Date(Date.now() - 1_000),
        usedAt: null,
        createdAt: new Date(),
        usuario: makeUsuario(),
      });

      await expect(
        service.resetPassword('token-de-prueba-1234567890', 'NuevaPassword1'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('updates the password and revokes every session', async () => {
      const { service, prisma } = setup();
      prisma.passwordResetToken.findUnique.mockResolvedValue({
        idToken: 1,
        idUsuario: 1,
        tokenHash: 'hash',
        expiresAt: new Date(Date.now() + 60_000),
        usedAt: null,
        createdAt: new Date(),
        usuario: makeUsuario(),
      });

      await service.resetPassword('token-de-prueba-1234567890', 'NuevaPassword1');

      expect(prisma.usuario.update).toHaveBeenCalledWith({
        where: { id_usuario: 1 },
        data: expect.objectContaining({
          password: expect.stringMatching(/^\$argon2id\$/),
          intentosFallidos: 0,
          bloqueadoHasta: null,
        }),
      });
      expect(prisma.passwordResetToken.updateMany).toHaveBeenCalledWith({
        where: { idUsuario: 1, usedAt: null },
        data: { usedAt: expect.any(Date) },
      });
      expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
        where: { idUsuario: 1, revokedAt: null },
        data: { revokedAt: expect.any(Date) },
      });
    });

    it('rejects a weak new password before touching the token', async () => {
      const { service, prisma } = setup();

      await expect(
        service.resetPassword('token-de-prueba-1234567890', 'abcdefg1'),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.passwordResetToken.findUnique).not.toHaveBeenCalled();
    });
  });

  describe('logout', () => {
    it('revokes a valid token', async () => {
      const { service, prisma } = setup();
      prisma.refreshToken.findUnique.mockResolvedValue(storedRefreshToken());

      await service.logout(cookieFor(10));

      expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
        where: { id: 10, revokedAt: null },
        data: { revokedAt: expect.any(Date) },
      });
    });

    it('is idempotent when the token is already revoked', async () => {
      const { service, prisma } = setup();
      prisma.refreshToken.findUnique.mockResolvedValue(
        storedRefreshToken({ revokedAt: new Date() }),
      );

      await service.logout(cookieFor(10));

      expect(prisma.refreshToken.updateMany).not.toHaveBeenCalled();
    });

    it('is a no-op for a malformed or unknown cookie', async () => {
      const { service, prisma } = setup();

      await service.logout('nope');
      prisma.refreshToken.findUnique.mockResolvedValue(null);
      await service.logout(cookieFor(10));

      expect(prisma.refreshToken.updateMany).not.toHaveBeenCalled();
    });
  });
});

async function errorMessage(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return '';
  } catch (error) {
    return (error as Error).message;
  }
}
