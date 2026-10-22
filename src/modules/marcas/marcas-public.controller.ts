import { Controller, Get, Query } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator.js';
import { PaginacionDto } from '../../common/dto/paginacion.dto.js';
import { MarcasPaginadasDto } from './dto/marca.dto.js';
import { MarcasService } from './marcas.service.js';

/** Public brand list. Only active brands are exposed. */
@ApiTags('marcas')
@Public()
@Controller('marcas')
export class MarcasPublicController {
  constructor(private readonly marcasService: MarcasService) {}

  @Get()
  @ApiOkResponse({ type: MarcasPaginadasDto })
  listar(@Query() paginacion: PaginacionDto): Promise<MarcasPaginadasDto> {
    return this.marcasService.listarPublicas(paginacion);
  }
}
