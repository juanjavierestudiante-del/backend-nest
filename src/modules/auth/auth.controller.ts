import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ApiBearerAuth,
  ApiNoContentResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { authThrottleLimit, AUTH_THROTTLE_TTL_MS } from './auth-throttle.js';
import { AuthService, type AuthResult, type ContextoAuth } from './auth.service.js';
import { ForgotPasswordDto } from './dto/forgot-password.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { RegisterDto } from './dto/register.dto.js';
import { ResetPasswordDto } from './dto/reset-password.dto.js';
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
  @ApiOperation({ summary: 'Registra un cliente y abre su sesión' })
  async register(
    @Body() dto: RegisterDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.register(dto, this.contexto(req));
    setRefreshCookie(res, result.refreshToken, this.cookieSettings);
    return this.toResponse(result);
  }

  @Public()
  @Throttle({ default: { limit: authThrottleLimit, ttl: AUTH_THROTTLE_TTL_MS } })
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Inicia sesión con email, contraseña y CAPTCHA' })
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.login(dto, this.contexto(req));
    setRefreshCookie(res, result.refreshToken, this.cookieSettings);
    return this.toResponse(result);
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 3_600_000 } })
  @Post('forgot-password')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Envía un enlace de recuperación si el correo existe' })
  @ApiNoContentResponse()
  async forgotPassword(@Body() dto: ForgotPasswordDto): Promise<void> {
    await this.authService.forgotPassword(dto.email);
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 3_600_000 } })
  @Post('reset-password')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Restablece la contraseña con un token de un solo uso' })
  @ApiNoContentResponse()
  async resetPassword(@Body() dto: ResetPasswordDto): Promise<void> {
    await this.authService.resetPassword(dto.token, dto.password);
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
    await this.authService.logout(readCookie(req), this.contexto(req));
    // Always clear, even when the token was already invalid: logout is idempotent.
    clearRefreshCookie(res, this.cookieSettings);
  }

  @ApiBearerAuth()
  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return this.authService.me(user.sub);
  }

  /** Body never carries refresh material; the refresh token travels in the cookie. */
  private toResponse(result: AuthResult) {
    return { usuario: result.usuario, accessToken: result.accessToken };
  }

  private contexto(req: Request): ContextoAuth {
    return {
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    };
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
