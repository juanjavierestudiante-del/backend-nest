import type { ConfigService } from '@nestjs/config';
import { RolUsuario } from '@prisma/client';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator.js';
import { AuthController } from './auth.controller.js';
import type { AuthService } from './auth.service.js';

function setup() {
  const authService = {
    actualizarPerfil: jest.fn().mockResolvedValue({
      usuario: { id_usuario: 7, nombre: 'Ana' },
      accessToken: 'new-access-token',
    }),
  };
  const config = {
    get: jest.fn((_key: string, defaultValue?: unknown) => defaultValue),
  };
  const controller = new AuthController(
    authService as unknown as AuthService,
    config as unknown as ConfigService,
  );
  return { controller, authService };
}

describe('AuthController PATCH /auth/profile', () => {
  it('delegates to the service with the authenticated user id', async () => {
    const { controller, authService } = setup();
    const user = { sub: 7, email: 'ana@example.com', role: RolUsuario.CLIENTE };

    const result = await controller.actualizarPerfil(user, { nombre: 'Ana' });

    expect(authService.actualizarPerfil).toHaveBeenCalledWith(7, { nombre: 'Ana' });
    expect(result).toEqual({
      usuario: { id_usuario: 7, nombre: 'Ana' },
      accessToken: 'new-access-token',
    });
  });

  it('is not a public route', () => {
    expect(
      Reflect.getMetadata(IS_PUBLIC_KEY, AuthController.prototype.actualizarPerfil),
    ).toBeUndefined();
  });
});
