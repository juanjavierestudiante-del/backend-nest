import { Controller, Get, Query } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator.js';
import { ConfiguracionEntregaRespuestaDto } from './dto/configuracion-entrega.dto.js';
import { ListarPuntosPublicosQueryDto } from './dto/listar-puntos-entrega.dto.js';
import { PuntosEntregaPaginadosDto } from './dto/punto-entrega.dto.js';
import { EntregaService } from './entrega.service.js';

@ApiTags('entrega')
@Public()
@Controller('entrega')
export class EntregaPublicController {
  constructor(private readonly entregaService: EntregaService) {}

  @Get('puntos')
  @ApiOkResponse({ type: PuntosEntregaPaginadosDto })
  listarPuntos(@Query() query: ListarPuntosPublicosQueryDto): Promise<PuntosEntregaPaginadosDto> {
    return this.entregaService.listarPublicos(query, query.tipo);
  }

  @Get('configuracion')
  @ApiOkResponse({ type: ConfiguracionEntregaRespuestaDto })
  obtenerConfiguracion(): Promise<ConfiguracionEntregaRespuestaDto> {
    return this.entregaService.obtenerConfiguracion();
  }
}
