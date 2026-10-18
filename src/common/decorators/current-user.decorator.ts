import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { RolUsuario } from '@prisma/client';

export interface AuthUser {
  sub: number;
  email: string;
  role: RolUsuario;
}

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthUser | undefined => {
    const request = ctx.switchToHttp().getRequest<{ user?: AuthUser }>();
    return request.user;
  },
);
