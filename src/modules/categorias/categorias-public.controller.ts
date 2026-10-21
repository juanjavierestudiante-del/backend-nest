import { Controller, Get, Param } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator.js';
import { CategoriasService } from './categorias.service.js';
import { CategoriaRespuestaDto, CategoriasArbolDto } from './dto/categoria.dto.js';

/** Public catalog tree. Only active categories are exposed. */
@ApiTags('categorias')
@Public()
@Controller('categorias')
export class CategoriasPublicController {
  constructor(private readonly categoriasService: CategoriasService) {}

  @Get()
  @ApiOkResponse({ type: CategoriasArbolDto })
  async listar(): Promise<CategoriasArbolDto> {
    return { data: await this.categoriasService.listarPublicas() };
  }

  @Get(':slug')
  @ApiOkResponse({ type: CategoriaRespuestaDto })
  async obtener(@Param('slug') slug: string): Promise<CategoriaRespuestaDto> {
    return { data: await this.categoriasService.obtenerPublicaPorSlug(slug) };
  }
}
