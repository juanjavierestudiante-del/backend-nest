import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { RolUsuario } from '@prisma/client';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { CambiarEstadoDto } from '../../common/dto/cambiar-estado.dto.js';
import { ActualizarPuntoEntregaDto } from './dto/actualizar-punto-entrega.dto.js';
import { ConfiguracionEntregaRespuestaDto } from './dto/configuracion-entrega.dto.js';
import { ConfigurarEntregaDto } from './dto/configurar-entrega.dto.js';
import { CrearPuntoEntregaDto } from './dto/crear-punto-entrega.dto.js';
import { ListarPuntosAdminQueryDto } from './dto/listar-puntos-entrega.dto.js';
import { PuntoEntregaRespuestaDto, PuntosEntregaPaginadosDto } from './dto/punto-entrega.dto.js';
import { EntregaService } from './entrega.service.js';

@ApiTags('entrega-admin')
@ApiBearerAuth()
@Roles(RolUsuario.ADMIN, RolUsuario.EMPLEADO)
@Controller('admin')
export class EntregaAdminController {
  constructor(private readonly entregaService: EntregaService) {}

  @Get('puntos-entrega')
  @ApiOkResponse({ type: PuntosEntregaPaginadosDto })
  listar(@Query() query: ListarPuntosAdminQueryDto): Promise<PuntosEntregaPaginadosDto> {
    return this.entregaService.listarAdmin(query, query.estado, query.tipo);
  }

  @Get('configuracion-entrega')
  @Roles(RolUsuario.ADMIN, RolUsuario.EMPLEADO)
  @ApiOkResponse({ type: ConfiguracionEntregaRespuestaDto })
  obtenerConfiguracion(): Promise<ConfiguracionEntregaRespuestaDto> {
    return this.entregaService.obtenerConfiguracion();
  }

  @Post('puntos-entrega')
  @Roles(RolUsuario.ADMIN)
  @ApiCreatedResponse({ type: PuntoEntregaRespuestaDto })
  async crear(@Body() dto: CrearPuntoEntregaDto): Promise<PuntoEntregaRespuestaDto> {
    return { data: await this.entregaService.crear(dto) };
  }

  @Patch('puntos-entrega/:id')
  @Roles(RolUsuario.ADMIN)
  @ApiOkResponse({ type: PuntoEntregaRespuestaDto })
  async actualizar(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ActualizarPuntoEntregaDto,
  ): Promise<PuntoEntregaRespuestaDto> {
    return { data: await this.entregaService.actualizar(id, dto) };
  }

  @Patch('puntos-entrega/:id/estado')
  @Roles(RolUsuario.ADMIN)
  @ApiOkResponse({ type: PuntoEntregaRespuestaDto })
  async cambiarEstado(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CambiarEstadoDto,
  ): Promise<PuntoEntregaRespuestaDto> {
    return { data: await this.entregaService.cambiarEstado(id, dto.estado) };
  }

  @Patch('configuracion-entrega')
  @Roles(RolUsuario.ADMIN)
  @ApiOkResponse({ type: ConfiguracionEntregaRespuestaDto })
  async actualizarConfiguracion(
    @Body() dto: ConfigurarEntregaDto,
  ): Promise<ConfiguracionEntregaRespuestaDto> {
    return this.entregaService.actualizarConfiguracion(dto);
  }
}
