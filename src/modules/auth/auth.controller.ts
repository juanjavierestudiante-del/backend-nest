import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseInterceptors,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { authThrottleLimit, AUTH_THROTTLE_TTL_MS } from './auth-throttle.js';
import { AuthService, type AuthResult } from './auth.service.js';
import { GoogleLoginDto } from './dto/google-login.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { RegisterDto } from './dto/register.dto.js';
import { ActualizarPerfilDto } from './dto/actualizar-perfil.dto.js';
import { NoStoreCacheInterceptor } from './no-store-cache.interceptor.js';
import {
  clearRefreshCookie,
  readRefreshCookieSettings,
  REFRESH_COOKIE_NAME,
  setRefreshCookie,
  type RefreshCookieSettings,
} from './refresh-cookie.js';

const MENSAJE_CREDENCIALES = 'Credenciales inválidas';

@ApiTags('auth')
@Controller('auth')
@UseInterceptors(NoStoreCacheInterceptor)
export class AuthController {
  private readonly frontendUrl: string;
  private readonly cookieSettings: RefreshCookieSettings;

  constructor(
    private readonly authService: AuthService,
    config: ConfigService,
  ) {
    this.frontendUrl = config.get<string>('FRONTEND_URL', '');
    this.cookieSettings = readRefreshCookieSettings(config);
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 3_600_000 } })
  @Post('register')
  async register(@Body() dto: RegisterDto, @Res({ passthrough: true }) res: Response) {
    const result = await this.authService.register(dto);
    setRefreshCookie(res, result.refreshToken, this.cookieSettings);
    return this.toResponse(result);
  }

  @Public()
  @Throttle({ default: { limit: authThrottleLimit, ttl: AUTH_THROTTLE_TTL_MS } })
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(@Body() dto: LoginDto, @Res({ passthrough: true }) res: Response) {
    const result = await this.authService.login(dto);
    setRefreshCookie(res, result.refreshToken, this.cookieSettings);
    return this.toResponse(result);
  }

  @Public()
  @Throttle({ default: { limit: authThrottleLimit, ttl: AUTH_THROTTLE_TTL_MS } })
  @Post('google')
  @HttpCode(HttpStatus.OK)
  async google(@Body() dto: GoogleLoginDto, @Res({ passthrough: true }) res: Response) {
    const result = await this.authService.loginGoogle(dto.credential);
    setRefreshCookie(res, result.refreshToken, this.cookieSettings);
    return this.toResponse(result);
  }

  @Public()
  @Throttle({ default: { limit: authThrottleLimit, ttl: AUTH_THROTTLE_TTL_MS } })
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.ensureAllowedOrigin(req);

    const result = await this.authService.refresh(readCookie(req));
    if (!result) {
      clearRefreshCookie(res, this.cookieSettings);
      throw new UnauthorizedException(MENSAJE_CREDENCIALES);
    }

    setRefreshCookie(res, result.refreshToken, this.cookieSettings);
    return this.toResponse(result);
  }

  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    this.ensureAllowedOrigin(req);
    await this.authService.logout(readCookie(req));
    // Always clear, even when the token was already invalid: logout is idempotent.
    clearRefreshCookie(res, this.cookieSettings);
  }

  @ApiBearerAuth()
  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return this.authService.me(user.sub);
  }

  @ApiBearerAuth()
  @Patch('profile')
  actualizarPerfil(@CurrentUser() user: AuthUser, @Body() dto: ActualizarPerfilDto) {
    return this.authService.actualizarPerfil(user.sub, dto);
  }

  /** Body never carries refresh material; the refresh token travels in the cookie. */
  private toResponse(result: AuthResult) {
    return { usuario: result.usuario, accessToken: result.accessToken };
  }

  /** Cookie-bound endpoints reject a present-but-foreign Origin header. */
  private ensureAllowedOrigin(req: Request): void {
    const origin = req.headers.origin;
    if (origin && origin !== this.frontendUrl) {
      throw new ForbiddenException('Origen no permitido');
    }
  }
}

function readCookie(req: Request): string | undefined {
  const cookies = (req as { cookies?: Record<string, string> }).cookies;
  return cookies?.[REFRESH_COOKIE_NAME];
}
