import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  EstadoGenerico,
  ProveedorAuth,
  RolUsuario,
  type RefreshToken,
  type Usuario,
} from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { AuthService } from './auth.service.js';
import { LoginDto } from './dto/login.dto.js';
import { RegisterDto } from './dto/register.dto.js';
import { PasswordService } from './password.service.js';
import { formatRefreshToken, hashRefreshSecret } from './refresh-token.util.js';

const mockVerifyIdToken = jest.fn();
jest.mock('google-auth-library', () => ({
  OAuth2Client: jest.fn().mockImplementation(() => ({
    verifyIdToken: (...args: unknown[]) => mockVerifyIdToken(...args),
  })),
}));

type CreateArgs = { data: Record<string, unknown> };

interface PrismaMock {
  usuario: { findUnique: jest.Mock; create: jest.Mock; update: jest.Mock };
  authAccount: { create: jest.Mock; findUnique: jest.Mock };
  carrito: { create: jest.Mock };
  refreshToken: { findUnique: jest.Mock; create: jest.Mock; updateMany: jest.Mock };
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
    fechaRegistro: new Date('2026-01-01T00:00:00.000Z'),
    fechaActualizacion: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

function makePrismaMock(): PrismaMock {
  const prisma: PrismaMock = {
    usuario: { findUnique: jest.fn(), create: jest.fn(), update: jest.fn() },
    authAccount: { create: jest.fn(), findUnique: jest.fn() },
    carrito: { create: jest.fn() },
    refreshToken: { findUnique: jest.fn(), create: jest.fn(), updateMany: jest.fn() },
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation((cb: (tx: PrismaMock) => unknown) => cb(prisma));
  prisma.carrito.create.mockResolvedValue({ idCarrito: 1, idUsuario: 1 });
  prisma.refreshToken.create.mockResolvedValue(makeRefreshToken({ id: 100 }));
  prisma.usuario.update.mockResolvedValue(makeUsuario());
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

function setup(configValues: Record<string, unknown> = { GOOGLE_CLIENT_ID: 'google-client-id' }) {
  const prisma = makePrismaMock();
  const passwords = new PasswordService();
  const jwt = { sign: jest.fn().mockReturnValue('access-token') };
  const config = {
    get: jest.fn((key: string, defaultValue?: unknown) =>
      key in configValues ? configValues[key] : defaultValue,
    ),
  };
  const service = new AuthService(
    prisma as unknown as PrismaService,
    jwt as unknown as JwtService,
    passwords,
    config as unknown as ConfigService,
  );
  return { service, prisma, passwords, jwt };
}

const googleTicket = (payload: Record<string, unknown> | undefined) => ({
  getPayload: () => payload,
});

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
  });

  describe('loginGoogle', () => {
    beforeEach(() => {
      mockVerifyIdToken.mockReset();
      mockVerifyIdToken.mockResolvedValue(
        googleTicket({
          sub: 'google-sub',
          email: 'GOOGLE@EXAMPLE.COM',
          email_verified: true,
          given_name: 'Gema',
          family_name: 'López',
          picture: 'https://example.com/avatar.png',
        }),
      );
    });

    it('reuses an existing GOOGLE account and issues session tokens', async () => {
      const { service, prisma, jwt } = setup();
      const usuario = makeUsuario({ email: 'google@example.com', password: null });
      prisma.authAccount.findUnique.mockResolvedValue({ usuario });

      const result = await service.loginGoogle('google-credential');

      expect(mockVerifyIdToken).toHaveBeenCalledWith({
        idToken: 'google-credential',
        audience: 'google-client-id',
      });
      expect(prisma.authAccount.findUnique).toHaveBeenCalledWith({
        where: {
          provider_providerUserId: { provider: ProveedorAuth.GOOGLE, providerUserId: 'google-sub' },
        },
        include: { usuario: true },
      });
      expect(prisma.usuario.create).not.toHaveBeenCalled();
      expect(prisma.authAccount.create).not.toHaveBeenCalled();
      expect(prisma.refreshToken.create).toHaveBeenCalled();
      expect(jwt.sign).toHaveBeenCalledWith(
        expect.objectContaining({ sub: usuario.id_usuario, role: RolUsuario.CLIENTE }),
      );
      expect(result.accessToken).toBe('access-token');
      expect(result.usuario).not.toHaveProperty('password');
    });

    it('creates a new Google user, its GOOGLE account and its cart', async () => {
      const { service, prisma } = setup();
      prisma.authAccount.findUnique.mockResolvedValue(null);
      prisma.usuario.findUnique.mockResolvedValue(null);
      prisma.usuario.create.mockImplementation((args: CreateArgs) =>
        Promise.resolve(
          makeUsuario({
            ...(args.data as Partial<Usuario>),
            id_usuario: 7,
            telefono: null,
            password: null,
          }),
        ),
      );
      prisma.authAccount.create.mockResolvedValue({});
      prisma.carrito.create.mockResolvedValue({ idCarrito: 1, idUsuario: 7 });

      const result = await service.loginGoogle('google-credential');

      expect(prisma.usuario.create).toHaveBeenCalledWith({
        data: {
          nombre: 'Gema',
          apellido: 'López',
          email: 'google@example.com',
          password: null,
          avatarUrl: 'https://example.com/avatar.png',
          rol: RolUsuario.CLIENTE,
          emailVerificado: true,
        },
      });
      expect(prisma.authAccount.create).toHaveBeenCalledWith({
        data: { idUsuario: 7, provider: ProveedorAuth.GOOGLE, providerUserId: 'google-sub' },
      });
      expect(prisma.carrito.create).toHaveBeenCalledWith({ data: { idUsuario: 7 } });
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(result.usuario.id_usuario).toBe(7);
      expect(result.usuario.telefono).toBeNull();
    });

    it('links a verified Google email to an existing local account', async () => {
      const { service, prisma } = setup();
      const local = makeUsuario({
        id_usuario: 3,
        email: 'google@example.com',
        password: '$argon2id$stored',
        emailVerificado: false,
      });
      prisma.authAccount.findUnique.mockResolvedValue(null);
      prisma.usuario.findUnique.mockResolvedValue(local);
      prisma.authAccount.create.mockResolvedValue({});
      prisma.usuario.update.mockResolvedValue({ ...local, emailVerificado: true });

      const result = await service.loginGoogle('google-credential');

      expect(prisma.authAccount.create).toHaveBeenCalledWith({
        data: { idUsuario: 3, provider: ProveedorAuth.GOOGLE, providerUserId: 'google-sub' },
      });
      expect(prisma.usuario.update).toHaveBeenCalledWith({
        where: { id_usuario: 3 },
        data: { emailVerificado: true },
      });
      expect(prisma.usuario.create).not.toHaveBeenCalled();
      expect(prisma.carrito.create).not.toHaveBeenCalled();
      expect(result.usuario.emailVerificado).toBe(true);
    });

    it('rejects linking a local account when Google did not verify the email', async () => {
      const { service, prisma } = setup();
      mockVerifyIdToken.mockResolvedValue(
        googleTicket({ sub: 'google-sub', email: 'local@example.com', email_verified: false }),
      );
      prisma.authAccount.findUnique.mockResolvedValue(null);
      prisma.usuario.findUnique.mockResolvedValue(
        makeUsuario({ email: 'local@example.com', password: '$argon2id$stored' }),
      );

      await expect(service.loginGoogle('google-credential')).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(prisma.authAccount.create).not.toHaveBeenCalled();
      expect(prisma.refreshToken.create).not.toHaveBeenCalled();
    });

    it('rejects inactive Google and local accounts', async () => {
      const google = setup();
      google.prisma.authAccount.findUnique.mockResolvedValue({
        usuario: makeUsuario({ estado: EstadoGenerico.Inactivo }),
      });
      await expect(google.service.loginGoogle('google-credential')).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(google.prisma.refreshToken.create).not.toHaveBeenCalled();

      const local = setup();
      local.prisma.authAccount.findUnique.mockResolvedValue(null);
      local.prisma.usuario.findUnique.mockResolvedValue(
        makeUsuario({ estado: EstadoGenerico.Inactivo, password: '$argon2id$stored' }),
      );
      await expect(local.service.loginGoogle('google-credential')).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(local.prisma.authAccount.create).not.toHaveBeenCalled();
    });

    it('rejects invalid tokens and payloads without subject or email', async () => {
      const { service, prisma } = setup();
      mockVerifyIdToken.mockRejectedValueOnce(new Error('invalid token'));
      await expect(service.loginGoogle('bad')).rejects.toBeInstanceOf(UnauthorizedException);

      mockVerifyIdToken.mockResolvedValueOnce(googleTicket({ sub: 'google-sub' }));
      await expect(service.loginGoogle('bad')).rejects.toBeInstanceOf(UnauthorizedException);

      mockVerifyIdToken.mockResolvedValueOnce(googleTicket({ email: 'google@example.com' }));
      await expect(service.loginGoogle('bad')).rejects.toBeInstanceOf(UnauthorizedException);
      expect(prisma.authAccount.findUnique).not.toHaveBeenCalled();
    });

    it('returns 503 when GOOGLE_CLIENT_ID is not configured', async () => {
      const { service, prisma } = setup({});

      await expect(service.loginGoogle('google-credential')).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
      expect(mockVerifyIdToken).not.toHaveBeenCalled();
      expect(prisma.authAccount.findUnique).not.toHaveBeenCalled();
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

  describe('actualizarPerfil', () => {
    it('updates the name and returns a fresh access token', async () => {
      const { service, prisma, jwt } = setup();
      prisma.usuario.findUnique.mockResolvedValue(makeUsuario());
      prisma.usuario.update.mockResolvedValue(makeUsuario({ nombre: 'Ana María' }));

      const result = await service.actualizarPerfil(1, { nombre: '  Ana María  ' });

      expect(prisma.usuario.update).toHaveBeenCalledWith({
        where: { id_usuario: 1 },
        data: { nombre: 'Ana María' },
      });
      expect(result.usuario.nombre).toBe('Ana María');
      expect(result.accessToken).toBe('access-token');
      expect(jwt.sign).toHaveBeenCalledWith(
        expect.objectContaining({ sub: 1, email: 'ana@example.com', role: RolUsuario.CLIENTE }),
      );
    });

    it('updates a non-empty last name', async () => {
      const { service, prisma } = setup();
      prisma.usuario.findUnique.mockResolvedValue(makeUsuario());
      prisma.usuario.update.mockResolvedValue(makeUsuario({ apellido: 'Gómez' }));

      const result = await service.actualizarPerfil(1, { apellido: '  Gómez  ' });

      expect(prisma.usuario.update).toHaveBeenCalledWith({
        where: { id_usuario: 1 },
        data: { apellido: 'Gómez' },
      });
      expect(result.usuario.apellido).toBe('Gómez');
    });

    it('clears the last name with null or an empty string', async () => {
      const conNull = setup();
      conNull.prisma.usuario.findUnique.mockResolvedValue(makeUsuario());
      conNull.prisma.usuario.update.mockResolvedValue(makeUsuario({ apellido: null }));
      await conNull.service.actualizarPerfil(1, { apellido: null });
      expect(conNull.prisma.usuario.update).toHaveBeenCalledWith({
        where: { id_usuario: 1 },
        data: { apellido: null },
      });

      const vacio = setup();
      vacio.prisma.usuario.findUnique.mockResolvedValue(makeUsuario());
      vacio.prisma.usuario.update.mockResolvedValue(makeUsuario({ apellido: null }));
      await vacio.service.actualizarPerfil(1, { apellido: '   ' });
      expect(vacio.prisma.usuario.update).toHaveBeenCalledWith({
        where: { id_usuario: 1 },
        data: { apellido: null },
      });
    });

    it('updates the phone and invalidates its verification', async () => {
      const { service, prisma } = setup();
      const actual = makeUsuario({ telefono: '+59170012345', telefonoVerificado: true });
      prisma.usuario.findUnique
        .mockResolvedValueOnce(actual)
        .mockResolvedValueOnce(null);
      prisma.usuario.update.mockResolvedValue({
        ...actual,
        telefono: '+59170099999',
        telefonoVerificado: false,
      });

      const result = await service.actualizarPerfil(1, { telefono: '+59170099999' });

      expect(prisma.usuario.findUnique).toHaveBeenNthCalledWith(2, {
        where: { telefono: '+59170099999' },
      });
      expect(prisma.usuario.update).toHaveBeenCalledWith({
        where: { id_usuario: 1 },
        data: { telefono: '+59170099999', telefonoVerificado: false },
      });
      expect(result.usuario.telefono).toBe('+59170099999');
      expect(result.usuario.telefonoVerificado).toBe(false);
    });

    it('keeps the verification when the normalized phone does not change', async () => {
      const { service, prisma } = setup();
      const actual = makeUsuario({ telefono: '+59170012345', telefonoVerificado: true });
      prisma.usuario.findUnique.mockResolvedValue(actual);

      const result = await service.actualizarPerfil(1, { telefono: '+59170012345' });

      expect(prisma.usuario.update).not.toHaveBeenCalled();
      expect(result.usuario.telefonoVerificado).toBe(true);
    });

    it('returns 409 when the phone belongs to another user', async () => {
      const { service, prisma } = setup();
      prisma.usuario.findUnique
        .mockResolvedValueOnce(makeUsuario())
        .mockResolvedValueOnce(makeUsuario({ id_usuario: 2, telefono: '+59170099999' }));

      await expect(
        service.actualizarPerfil(1, { telefono: '+59170099999' }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.usuario.update).not.toHaveBeenCalled();
    });

    it('returns 409 on a P2002 race condition', async () => {
      const { service, prisma } = setup();
      prisma.usuario.findUnique
        .mockResolvedValueOnce(makeUsuario())
        .mockResolvedValueOnce(null);
      prisma.usuario.update.mockRejectedValue(
        Object.assign(new Error('Unique constraint failed'), { code: 'P2002' }),
      );

      await expect(
        service.actualizarPerfil(1, { telefono: '+59170099999' }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('rejects an empty body before touching the database', async () => {
      const { service, prisma } = setup();

      await expect(service.actualizarPerfil(1, {})).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(prisma.usuario.findUnique).not.toHaveBeenCalled();
    });

    it('rejects an unknown or inactive user', async () => {
      const unknown = setup();
      unknown.prisma.usuario.findUnique.mockResolvedValue(null);
      await expect(
        unknown.service.actualizarPerfil(999, { nombre: 'Ana' }),
      ).rejects.toBeInstanceOf(UnauthorizedException);

      const inactive = setup();
      inactive.prisma.usuario.findUnique.mockResolvedValue(
        makeUsuario({ estado: EstadoGenerico.Inactivo }),
      );
      await expect(
        inactive.service.actualizarPerfil(1, { nombre: 'Ana' }),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('returns the public user and never touches refresh tokens or the cookie', async () => {
      const { service, prisma } = setup();
      prisma.usuario.findUnique.mockResolvedValue(makeUsuario());
      prisma.usuario.update.mockResolvedValue(makeUsuario({ nombre: 'Ana María' }));

      const result = await service.actualizarPerfil(1, { nombre: 'Ana María' });

      expect(result.usuario).not.toHaveProperty('password');
      expect(result.usuario).not.toHaveProperty('tokenHash');
      expect(result).not.toHaveProperty('refreshToken');
      expect(JSON.stringify(result.usuario)).not.toContain('$argon2');
      expect(prisma.refreshToken.create).not.toHaveBeenCalled();
      expect(prisma.refreshToken.updateMany).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('does not update fields that were not sent', async () => {
      const { service, prisma } = setup();
      prisma.usuario.findUnique.mockResolvedValue(makeUsuario());
      prisma.usuario.update.mockResolvedValue(makeUsuario({ nombre: 'Ana María' }));

      await service.actualizarPerfil(1, { nombre: 'Ana María' });

      const updateArgs = prisma.usuario.update.mock.calls[0][0] as {
        data: Record<string, unknown>;
      };
      expect(updateArgs.data).toEqual({ nombre: 'Ana María' });
      expect(updateArgs.data).not.toHaveProperty('email');
      expect(updateArgs.data).not.toHaveProperty('rol');
      expect(updateArgs.data).not.toHaveProperty('estado');
      expect(updateArgs.data).not.toHaveProperty('password');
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
