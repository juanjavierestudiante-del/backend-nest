import type { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import { EstadoGenerico, RolUsuario } from '@prisma/client';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator.js';
import { REFRESH_COOKIE_NAME } from './refresh-cookie.js';
import { AuthController } from './auth.controller.js';
import type { AuthService } from './auth.service.js';

function setup() {
  const authService = {
    loginGoogle: jest.fn().mockResolvedValue({
      usuario: {
        id_usuario: 7,
        nombre: 'Gema',
        apellido: 'López',
        email: 'gema@example.com',
        telefono: null,
        rol: RolUsuario.CLIENTE,
        estado: EstadoGenerico.Activo,
        emailVerificado: true,
        telefonoVerificado: false,
      },
      accessToken: 'access-token',
      refreshToken: '12.refresh-secret',
    }),
  };
  const config = {
    get: jest.fn((key: string, defaultValue?: unknown) =>
      key === 'FRONTEND_URL' ? 'http://localhost:5173' : defaultValue,
    ),
  };
  const controller = new AuthController(
    authService as unknown as AuthService,
    config as unknown as ConfigService,
  );
  return { controller, authService };
}

describe('AuthController POST /auth/google', () => {
  it('delegates the credential, sets the refresh cookie and hides the refresh token', async () => {
    const { controller, authService } = setup();
    const res = { cookie: jest.fn() };

    const result = await controller.google(
      { credential: 'google-id-token' },
      res as unknown as Response,
    );

    expect(authService.loginGoogle).toHaveBeenCalledWith('google-id-token');
    expect(res.cookie).toHaveBeenCalledWith(
      REFRESH_COOKIE_NAME,
      '12.refresh-secret',
      expect.objectContaining({ httpOnly: true, path: '/auth' }),
    );
    expect(result).toEqual({
      usuario: expect.objectContaining({ id_usuario: 7, email: 'gema@example.com' }),
      accessToken: 'access-token',
    });
    expect(result).not.toHaveProperty('refreshToken');
  });

  it('is a public route', () => {
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, AuthController.prototype.google)).toBe(true);
  });
});
