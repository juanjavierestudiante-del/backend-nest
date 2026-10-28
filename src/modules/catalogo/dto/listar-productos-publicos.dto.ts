import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { PaginacionDto } from '../../../common/dto/paginacion.dto.js';

/** Public product filters. Both are optional and combine with AND. */
export class ListarProductosPublicosDto extends PaginacionDto {
  @ApiPropertyOptional({
    description: 'Slug de una categoría activa; incluye sus subcategorías activas.',
    maxLength: 150,
  })
  @IsOptional()
  @IsString()
  @MaxLength(150)
  categoria?: string;

  @ApiPropertyOptional({
    description: 'Búsqueda parcial por nombre (sin distinguir mayúsculas).',
    maxLength: 150,
  })
  @IsOptional()
  @IsString()
  @MaxLength(150)
  busqueda?: string;
}
