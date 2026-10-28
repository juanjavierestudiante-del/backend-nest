import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator.js';
import { CatalogoService } from './catalogo.service.js';
import { ListarProductosPublicosDto } from './dto/listar-productos-publicos.dto.js';
import {
  ProductoPublicoRespuestaDto,
  ProductosPublicosPaginadosDto,
} from './dto/producto-publico.dto.js';

/** Public catalog: active products of active categories only. */
@ApiTags('productos')
@Public()
@Controller('productos')
export class CatalogoController {
  constructor(private readonly catalogoService: CatalogoService) {}

  @Get()
  @ApiOkResponse({ type: ProductosPublicosPaginadosDto })
  listar(@Query() filtros: ListarProductosPublicosDto): Promise<ProductosPublicosPaginadosDto> {
    return this.catalogoService.listar(filtros);
  }

  @Get(':slug')
  @ApiOkResponse({ type: ProductoPublicoRespuestaDto })
  async obtener(@Param('slug') slug: string): Promise<ProductoPublicoRespuestaDto> {
    return { data: await this.catalogoService.obtenerPorSlug(slug) };
  }
}
