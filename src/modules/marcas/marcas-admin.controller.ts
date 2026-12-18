import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { RolUsuario } from '@prisma/client';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { CambiarEstadoDto } from '../../common/dto/cambiar-estado.dto.js';
import { ListarAdminQueryDto } from '../../common/dto/listar-admin.dto.js';
import { ActualizarMarcaDto } from './dto/actualizar-marca.dto.js';
import { CrearMarcaDto } from './dto/crear-marca.dto.js';
import { MarcaRespuestaDto, MarcasPaginadasDto } from './dto/marca.dto.js';
import { MarcasService } from './marcas.service.js';

/** Brand back office. EMPLEADO can read; only ADMIN can write. */
@ApiTags('marcas-admin')
@ApiBearerAuth()
@Roles(RolUsuario.ADMIN, RolUsuario.EMPLEADO)
@Controller('admin/marcas')
export class MarcasAdminController {
  constructor(private readonly marcasService: MarcasService) {}

  @Get()
  @ApiOkResponse({ type: MarcasPaginadasDto })
  listar(@Query() paginacion: ListarAdminQueryDto): Promise<MarcasPaginadasDto> {
    return this.marcasService.listarAdmin(paginacion);
  }

  @Post()
  @Roles(RolUsuario.ADMIN)
  @ApiCreatedResponse({ type: MarcaRespuestaDto })
  async crear(@Body() dto: CrearMarcaDto): Promise<MarcaRespuestaDto> {
    return { data: await this.marcasService.crear(dto) };
  }

  @Patch(':id/estado')
  @Roles(RolUsuario.ADMIN)
  @ApiOkResponse({ type: MarcaRespuestaDto })
  async cambiarEstado(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CambiarEstadoDto,
  ): Promise<MarcaRespuestaDto> {
    return { data: await this.marcasService.cambiarEstado(id, dto.estado) };
  }

  @Patch(':id')
  @Roles(RolUsuario.ADMIN)
  @ApiOkResponse({ type: MarcaRespuestaDto })
  async actualizar(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ActualizarMarcaDto,
  ): Promise<MarcaRespuestaDto> {
    return { data: await this.marcasService.actualizar(id, dto) };
  }
}
