import { plainToInstance, Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Min,
  validateSync,
} from 'class-validator';

// Durations accepted by jsonwebtoken / the refresh-cookie helper: 15m, 7d, 12h, 30s…
const FORMATO_DURACION = /^\d+(s|m|h|d)$/;

export class EnvironmentVariables {
  @IsString()
  DATABASE_URL!: string;

  @IsString()
  DIRECT_URL!: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  PORT?: number;

  @IsOptional()
  @IsString()
  NODE_ENV?: string;

  // Exact frontend origin (no wildcards); used for CORS and cookie trust.
  @IsUrl({ require_tld: false, require_protocol: true })
  FRONTEND_URL!: string;

  @IsString()
  JWT_SECRET!: string;

  @IsOptional()
  @IsString()
  @Matches(FORMATO_DURACION, {
    message: 'JWT_EXPIRES_IN must look like 15m, 12h or 7d',
  })
  JWT_EXPIRES_IN?: string;

  @IsOptional()
  @IsString()
  @Matches(FORMATO_DURACION, {
    message: 'JWT_REFRESH_EXPIRES_IN must look like 30s, 12h or 7d',
  })
  JWT_REFRESH_EXPIRES_IN?: string;

  @IsOptional()
  @IsEmail()
  ADMIN_EMAIL?: string;

  @IsOptional()
  @IsString()
  ADMIN_PASSWORD?: string;

  // Explicit transform: class-validator's implicit Boolean() would turn the
  // string "false" into true.
  @IsOptional()
  @Transform(({ value }) => {
    if (typeof value === 'boolean') return value;
    if (value === 'true' || value === '1') return true;
    if (value === 'false' || value === '0') return false;
    return value;
  })
  @IsBoolean()
  COOKIE_SECURE?: boolean;

  @IsOptional()
  @IsIn(['lax', 'strict', 'none'])
  COOKIE_SAMESITE?: 'lax' | 'strict' | 'none';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  TRUST_PROXY?: number;

  // Interactive-transaction limits for the order/inventory services (ms).
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  PRISMA_TX_TIMEOUT_MS?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  PRISMA_TX_MAX_WAIT_MS?: number;

  // Per-client request cap for POST /auth/login and /auth/refresh, over a
  // 15-minute window. Defaults to 10 when unset.
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  AUTH_THROTTLE_LIMIT?: number;

  // Account lockout after N failed logins.
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  LOGIN_MAX_ATTEMPTS?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  LOGIN_LOCK_MINUTES?: number;

  // Cloudflare Turnstile. Disabled by default outside production.
  @IsOptional()
  @Transform(({ value }) => {
    if (typeof value === 'boolean') return value;
    if (value === 'true' || value === '1') return true;
    if (value === 'false' || value === '0') return false;
    return value;
  })
  @IsBoolean()
  CAPTCHA_ENABLED?: boolean;

  @IsOptional()
  @IsString()
  TURNSTILE_SECRET_KEY?: string;

  // Password reset delivery.
  @IsOptional()
  @IsString()
  RESEND_API_KEY?: string;

  @IsOptional()
  @IsString()
  MAIL_FROM?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  PASSWORD_RESET_TTL_MINUTES?: number;

  @IsOptional()
  @IsString()
  CLOUDINARY_CLOUD_NAME?: string;

  @IsOptional()
  @IsString()
  CLOUDINARY_API_KEY?: string;

  @IsOptional()
  @IsString()
  CLOUDINARY_API_SECRET?: string;
}

export function validateEnv(config: Record<string, unknown>): EnvironmentVariables {
  const validated = plainToInstance(EnvironmentVariables, config);
  const errors = validateSync(validated, { skipMissingProperties: false });
  if (errors.length > 0) {
    throw new Error(`Invalid environment variables: ${errors.toString()}`);
  }

  // Cross-field rule: SameSite=None is only accepted over secure transport.
  if (validated.COOKIE_SAMESITE === 'none' && validated.COOKIE_SECURE !== true) {
    throw new Error(
      'Invalid environment variables: COOKIE_SAMESITE=none requires COOKIE_SECURE=true',
    );
  }

  // Captcha is mandatory in production; in development it is opt-in so the
  // normal login flow and the e2e tests do not need Cloudflare keys.
  validated.CAPTCHA_ENABLED =
    validated.CAPTCHA_ENABLED ?? validated.NODE_ENV === 'production';
  if (validated.CAPTCHA_ENABLED && !validated.TURNSTILE_SECRET_KEY) {
    throw new Error(
      'Invalid environment variables: CAPTCHA_ENABLED=true requires TURNSTILE_SECRET_KEY',
    );
  }

  return validated;
}
