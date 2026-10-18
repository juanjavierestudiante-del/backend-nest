import { ConflictException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { EstadoGenerico, ProveedorAuth, RolUsuario, type Usuario } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { AuthService } from './auth.service.js';
import { LoginDto } from './dto/login.dto.js';
import { RegisterDto } from './dto/register.dto.js';
import { PasswordService } from './password.service.js';

type CreateArgs = { data: Record<string, unknown> };

interface PrismaMock {
  usuario: { findUnique: jest.Mock; create: jest.Mock };
  authAccount: { create: jest.Mock };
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
    usuario: { findUnique: jest.fn(), create: jest.fn() },
    authAccount: { create: jest.fn() },
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation((cb: (tx: PrismaMock) => unknown) => cb(prisma));
  return prisma;
}

function setup() {
  const prisma = makePrismaMock();
  const passwords = new PasswordService();
  const jwt = { sign: jest.fn().mockReturnValue('access-token') };
  const service = new AuthService(
    prisma as unknown as PrismaService,
    jwt as unknown as JwtService,
    passwords,
  );
  return { service, prisma, passwords, jwt };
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
});

async function errorMessage(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return '';
  } catch (error) {
    return (error as Error).message;
  }
}
