import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { RolUsuario } from '@prisma/client';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { CambiarEstadoDto } from '../../common/dto/cambiar-estado.dto.js';
import { ListarAdminQueryDto } from '../../common/dto/listar-admin.dto.js';
import { AtributosService } from './atributos.service.js';
import { ActualizarAtributoDto } from './dto/actualizar-atributo.dto.js';
import { ActualizarValorAtributoDto } from './dto/actualizar-valor-atributo.dto.js';
import {
  AtributoRespuestaDto,
  AtributosPaginadosDto,
  ValorAtributoRespuestaDto,
  ValoresAtributoPaginadosDto,
} from './dto/atributo.dto.js';
import { CrearAtributoDto } from './dto/crear-atributo.dto.js';
import { CrearValorAtributoDto } from './dto/crear-valor-atributo.dto.js';

/** Attribute back office. EMPLEADO can read; only ADMIN can write. */
@ApiTags('atributos-admin')
@ApiBearerAuth()
@Roles(RolUsuario.ADMIN, RolUsuario.EMPLEADO)
@Controller('admin/atributos')
export class AtributosAdminController {
  constructor(private readonly atributosService: AtributosService) {}

  @Get()
  @ApiOkResponse({ type: AtributosPaginadosDto })
  listar(@Query() paginacion: ListarAdminQueryDto): Promise<AtributosPaginadosDto> {
    return this.atributosService.listar(paginacion);
  }

  @Get(':id/valores')
  @ApiOkResponse({ type: ValoresAtributoPaginadosDto })
  listarValores(
    @Param('id', ParseIntPipe) id: number,
    @Query() paginacion: ListarAdminQueryDto,
  ): Promise<ValoresAtributoPaginadosDto> {
    return this.atributosService.listarValores(id, paginacion);
  }

  @Post()
  @Roles(RolUsuario.ADMIN)
  @ApiCreatedResponse({ type: AtributoRespuestaDto })
  async crear(@Body() dto: CrearAtributoDto): Promise<AtributoRespuestaDto> {
    return { data: await this.atributosService.crear(dto) };
  }

  @Post(':id/valores')
  @Roles(RolUsuario.ADMIN)
  @ApiCreatedResponse({ type: ValorAtributoRespuestaDto })
  async crearValor(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CrearValorAtributoDto,
  ): Promise<ValorAtributoRespuestaDto> {
    return { data: await this.atributosService.crearValor(id, dto) };
  }

  @Patch(':id/estado')
  @Roles(RolUsuario.ADMIN)
  @ApiOkResponse({ type: AtributoRespuestaDto })
  async cambiarEstado(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CambiarEstadoDto,
  ): Promise<AtributoRespuestaDto> {
    return { data: await this.atributosService.cambiarEstado(id, dto.estado) };
  }

  @Patch(':id/valores/:idValor/estado')
  @Roles(RolUsuario.ADMIN)
  @ApiOkResponse({ type: ValorAtributoRespuestaDto })
  async cambiarEstadoValor(
    @Param('id', ParseIntPipe) id: number,
    @Param('idValor', ParseIntPipe) idValor: number,
    @Body() dto: CambiarEstadoDto,
  ): Promise<ValorAtributoRespuestaDto> {
    return {
      data: await this.atributosService.cambiarEstadoValor(id, idValor, dto.estado),
    };
  }

  @Patch(':id/valores/:idValor')
  @Roles(RolUsuario.ADMIN)
  @ApiOkResponse({ type: ValorAtributoRespuestaDto })
  async actualizarValor(
    @Param('id', ParseIntPipe) id: number,
    @Param('idValor', ParseIntPipe) idValor: number,
    @Body() dto: ActualizarValorAtributoDto,
  ): Promise<ValorAtributoRespuestaDto> {
    return { data: await this.atributosService.actualizarValor(id, idValor, dto) };
  }

  @Patch(':id')
  @Roles(RolUsuario.ADMIN)
  @ApiOkResponse({ type: AtributoRespuestaDto })
  async actualizar(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ActualizarAtributoDto,
  ): Promise<AtributoRespuestaDto> {
    return { data: await this.atributosService.actualizar(id, dto) };
  }
}
