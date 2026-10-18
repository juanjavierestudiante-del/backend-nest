import { SetMetadata } from '@nestjs/common';
import type { RolUsuario } from '@prisma/client';

export const ROLES_KEY = 'roles';

/**
 * Restricts a route to the given roles. Without it, any authenticated user is
 * allowed (JwtAuthGuard already enforces default-deny).
 */
export const Roles = (...roles: RolUsuario[]): MethodDecorator & ClassDecorator =>
  SetMetadata(ROLES_KEY, roles);
