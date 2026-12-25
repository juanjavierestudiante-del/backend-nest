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
  Max,
  MaxLength,
  Min,
  validateSync,
} from 'class-validator';
import { assertLoopbackOpenCodeUrl } from './opencode-url.js';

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
  @Min(1)
  @Max(65_535)
  PORT?: number;

  @IsOptional()
  @IsIn(['development', 'test', 'production'])
  NODE_ENV?: 'development' | 'test' | 'production';

  @IsOptional()
  @IsString()
  BIND_HOST?: string;

  // Exact frontend origin (no wildcards); used for CORS and cookie trust.
  @Transform(({ value }) => (typeof value === 'string' ? value.replace(/\/+$/, '') : value))
  @IsUrl({ require_tld: false, require_protocol: true })
  FRONTEND_URL!: string;

  @IsString()
  JWT_SECRET!: string;

  @IsOptional()
  @IsString()
  GOOGLE_CLIENT_ID?: string;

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

  @Transform(({ value }) =>
    typeof value === 'string' && value.trim() === '' ? undefined : value,
  )
  @IsOptional()
  @IsString()
  @MaxLength(100, {
    message: 'COOKIE_PATH must be at most 100 characters',
  })
  @Matches(/^(?!.*(?:^|\/)\.{1,2}(?:\/|$))\/(?!\/)(?:[A-Za-z0-9._~-]+\/)*[A-Za-z0-9._~-]*$/, {
    message:
      'COOKIE_PATH must be an absolute path without ";", "?", "#", "\\", "//", "." or ".." segments, spaces or control characters',
  })
  COOKIE_PATH?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  TRUST_PROXY?: number;

  // Interactive-transaction limits for the order/inventory services (ms).
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  PRISMA_TX_TIMEOUT_MS?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  PRISMA_TX_MAX_WAIT_MS?: number;

  // Per-client request cap for POST /auth/login and /auth/refresh, over a
  // 15-minute window. Defaults to 10 when unset.
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  AUTH_THROTTLE_LIMIT?: number;

  @IsOptional()
  @IsString()
  CLOUDINARY_CLOUD_NAME?: string;

  @IsOptional()
  @IsString()
  CLOUDINARY_API_KEY?: string;

  @IsOptional()
  @IsString()
  CLOUDINARY_API_SECRET?: string;

  // Importador personal de catálogo. Solo se activa con el literal exacto "true".
  @IsOptional()
  @Transform(({ value }) => {
    if (value === undefined) return undefined;
    if (value === 'true') return true;
    if (value === 'false') return false;
    return value;
  })
  @IsBoolean({ message: 'IMPORTADOR_ENABLED must be exactly "true" or "false".' })
  IMPORTADOR_ENABLED?: boolean;

  @IsOptional()
  @IsString()
  IMPORTADOR_DATA_DIR?: string;

  /**
   * internal: NestJS inicia y conversa con su propio OpenCode (flujo anterior).
   * external: la conversacion vive en OpenCode y solo se ingieren propuestas.
   */
  @IsOptional()
  @IsIn(['internal', 'external'])
  IMPORTADOR_MODE?: 'internal' | 'external';

  @IsOptional()
  @IsString()
  OPENCODE_BASE_URL?: string;

  @IsOptional()
  @IsString()
  OPENCODE_PASSWORD?: string;

  @IsOptional()
  @IsString()
  OPENCODE_PASSWORD_FILE?: string;

  @IsOptional()
  @Transform(({ value }) => toBoolean(value))
  @IsBoolean()
  OPENCODE_MANAGED?: boolean;

  @IsOptional()
  @IsString()
  OPENCODE_WORKSPACE?: string;

  @IsOptional()
  @IsString()
  OPENCODE_AGENT?: string;

  @IsOptional()
  @IsString()
  OPENCODE_MODEL?: string;

  @IsOptional()
  @IsString()
  OPENCODE_BIN?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(65_535)
  OPENCODE_PORT?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1_000)
  OPENCODE_START_TIMEOUT_MS?: number;
}

function toBoolean(value: unknown): unknown {
  if (typeof value === 'boolean') return value;
  if (value === 'true' || value === '1') return true;
  if (value === 'false' || value === '0') return false;
  return value;
}

export function validateEnv(config: Record<string, unknown>): EnvironmentVariables {
  const validated = plainToInstance(EnvironmentVariables, config);
  const errors = validateSync(validated, { skipMissingProperties: false });
  if (errors.length > 0) {
    if (errors.some((error) => error.property === 'IMPORTADOR_ENABLED')) {
      throw new Error(
        'Invalid environment variables: IMPORTADOR_ENABLED must be exactly "true" or "false".',
      );
    }
    throw new Error(`Invalid environment variables: ${errors.toString()}`);
  }

  // Cross-field rule: SameSite=None is only accepted over secure transport.
  if (validated.COOKIE_SAMESITE === 'none' && validated.COOKIE_SECURE !== true) {
    throw new Error(
      'Invalid environment variables: COOKIE_SAMESITE=none requires COOKIE_SECURE=true',
    );
  }

  if (validated.NODE_ENV === 'production') {
    if (validated.JWT_SECRET.length < 32) {
      throw new Error(
        'Invalid environment variables: JWT_SECRET must be at least 32 characters in production',
      );
    }
    if (esHostLocal(validated.FRONTEND_URL)) {
      throw new Error(
        'Invalid environment variables: FRONTEND_URL cannot point to localhost in production',
      );
    }
    if (validated.COOKIE_SECURE !== true) {
      throw new Error(
        'Invalid environment variables: COOKIE_SECURE must be true in production',
      );
    }
    if (validated.COOKIE_SAMESITE === undefined) {
      throw new Error(
        'Invalid environment variables: COOKIE_SAMESITE must be explicitly set in production',
      );
    }
  }

  // The importer is a local-only tool. It must never be enabled in production,
  // even if someone accidentally sets the flag in the hosting environment.
  validated.IMPORTADOR_ENABLED = validated.IMPORTADOR_ENABLED ?? false;
  if (validated.NODE_ENV === 'production' && validated.IMPORTADOR_ENABLED) {
    throw new Error(
      'Invalid environment variables: IMPORTADOR_ENABLED cannot be true in production',
    );
  }

  if (validated.IMPORTADOR_ENABLED && validated.OPENCODE_BASE_URL) {
    try {
      assertLoopbackOpenCodeUrl(validated.OPENCODE_BASE_URL);
    } catch (error) {
      throw new Error(
        `Invalid environment variables: ${error instanceof Error ? error.message : 'OPENCODE_BASE_URL is invalid'}`,
      );
    }
  }

  return validated;
}

function esHostLocal(frontendUrl: string): boolean {
  const hostname = new URL(frontendUrl).hostname.toLowerCase();
  return (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '0.0.0.0' ||
    hostname === '::1' ||
    hostname === '[::1]' ||
    hostname.endsWith('.localhost')
  );
}
