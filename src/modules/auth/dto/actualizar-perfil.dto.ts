import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { normalizarTelefonoBolivia } from '../../../common/utils/auth.helpers.js';

const trimIfString = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class ActualizarPerfilDto {
  @ApiPropertyOptional({ maxLength: 150 })
  @ValidateIf((_object, value) => value !== undefined)
  @Transform(trimIfString)
  @IsString()
  @MinLength(1)
  @MaxLength(150)
  nombre?: string;

  @ApiPropertyOptional({ nullable: true, maxLength: 150 })
  @ValidateIf((_object, value) => value !== undefined && value !== null)
  @Transform(trimIfString)
  @IsString()
  @MaxLength(150)
  apellido?: string | null;

  @ApiPropertyOptional({ example: '+59170012345' })
  @ValidateIf((_object, value) => value !== undefined)
  @Transform(({ value }) =>
    typeof value === 'string' ? normalizarTelefonoBolivia(value) : value,
  )
  @IsString()
  @Matches(/^\+591\d{8}$/, { message: 'El teléfono debe tener el formato +591XXXXXXXX' })
  telefono?: string;
}
