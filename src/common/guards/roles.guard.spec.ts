import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RolUsuario } from '@prisma/client';
import type { AuthUser } from '../decorators/current-user.decorator.js';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator.js';
import { ROLES_KEY } from '../decorators/roles.decorator.js';
import { RolesGuard } from './roles.guard.js';

function makeContext(user?: AuthUser): ExecutionContext {
  return {
    getHandler: () => () => undefined,
    getClass: () => class Test {},
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
}

function makeReflector(values: { isPublic?: boolean; roles?: RolUsuario[] }): Reflector {
  return {
    getAllAndOverride: (key: string): unknown => {
      if (key === IS_PUBLIC_KEY) return values.isPublic;
      if (key === ROLES_KEY) return values.roles;
      return undefined;
    },
  } as unknown as Reflector;
}

const cliente: AuthUser = { sub: 1, email: 'cliente@example.com', role: RolUsuario.CLIENTE };
const admin: AuthUser = { sub: 2, email: 'admin@example.com', role: RolUsuario.ADMIN };

describe('RolesGuard', () => {
  it('allows any authenticated user when there is no @Roles', () => {
    const guard = new RolesGuard(makeReflector({}));
    expect(guard.canActivate(makeContext(cliente))).toBe(true);
  });

  it('allows a matching role', () => {
    const guard = new RolesGuard(makeReflector({ roles: [RolUsuario.ADMIN] }));
    expect(guard.canActivate(makeContext(admin))).toBe(true);
  });

  it('throws 403 when the role does not match', () => {
    const guard = new RolesGuard(makeReflector({ roles: [RolUsuario.ADMIN] }));
    expect(() => guard.canActivate(makeContext(cliente))).toThrow(ForbiddenException);
  });

  it('throws 403 when the user has no role', () => {
    const guard = new RolesGuard(makeReflector({ roles: [RolUsuario.ADMIN] }));
    expect(() => guard.canActivate(makeContext(undefined))).toThrow(ForbiddenException);
  });

  it('allows a public route even with @Roles', () => {
    const guard = new RolesGuard(makeReflector({ isPublic: true, roles: [RolUsuario.ADMIN] }));
    expect(guard.canActivate(makeContext(cliente))).toBe(true);
  });
});
