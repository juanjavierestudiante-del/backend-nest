import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import {
  normalizarEmail,
  normalizarTelefonoBolivia,
} from '../../../common/utils/auth.helpers.js';

export class RegisterDto {
  @ApiProperty({ maxLength: 150 })
  @IsString()
  @MinLength(1)
  @MaxLength(150)
  nombre!: string;

  @ApiPropertyOptional({ maxLength: 150 })
  @IsOptional()
  @IsString()
  @MaxLength(150)
  apellido?: string;

  @ApiProperty({ example: 'ana@example.com' })
  @Transform(({ value }) => (typeof value === 'string' ? normalizarEmail(value) : value))
  @IsEmail()
  email!: string;

  @ApiProperty({ example: '+59170012345' })
  @Transform(({ value }) => (typeof value === 'string' ? normalizarTelefonoBolivia(value) : value))
  @Matches(/^\+591\d{8}$/, { message: 'El teléfono debe tener el formato +591XXXXXXXX' })
  telefono!: string;

  @ApiProperty({ minLength: 8, maxLength: 72 })
  @IsString()
  @MinLength(8)
  @MaxLength(72)
  @Matches(/^(?=.*[A-Za-z])(?=.*\d).+$/, {
    message: 'La contraseña debe incluir al menos una letra y un número',
  })
  password!: string;

  @ApiPropertyOptional({ description: 'Token de Cloudflare Turnstile' })
  @IsOptional()
  @IsString()
  @MaxLength(4096)
  captchaToken?: string;
}
