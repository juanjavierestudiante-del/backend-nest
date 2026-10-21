import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { RolUsuario } from '@prisma/client';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { CategoriasService } from './categorias.service.js';
import { ActualizarCategoriaDto } from './dto/actualizar-categoria.dto.js';
import { CambiarEstadoCategoriaDto } from './dto/cambiar-estado-categoria.dto.js';
import {
  CategoriaEstadoRespuestaDto,
  CategoriaRespuestaDto,
  CategoriasArbolDto,
} from './dto/categoria.dto.js';
import { CrearCategoriaDto } from './dto/crear-categoria.dto.js';

/** Category back office. EMPLEADO can read; only ADMIN can write. */
@ApiTags('categorias-admin')
@ApiBearerAuth()
@Roles(RolUsuario.ADMIN, RolUsuario.EMPLEADO)
@Controller('admin/categorias')
export class CategoriasAdminController {
  constructor(private readonly categoriasService: CategoriasService) {}

  @Get()
  @ApiOkResponse({ type: CategoriasArbolDto })
  async listar(): Promise<CategoriasArbolDto> {
    return { data: await this.categoriasService.listarAdmin() };
  }

  @Get(':id')
  @ApiOkResponse({ type: CategoriaRespuestaDto })
  async obtener(@Param('id', ParseIntPipe) id: number): Promise<CategoriaRespuestaDto> {
    return { data: await this.categoriasService.obtenerAdminPorId(id) };
  }

  @Post()
  @Roles(RolUsuario.ADMIN)
  @ApiCreatedResponse({ type: CategoriaRespuestaDto })
  async crear(@Body() dto: CrearCategoriaDto): Promise<CategoriaRespuestaDto> {
    return { data: await this.categoriasService.crear(dto) };
  }

  @Patch(':id/estado')
  @Roles(RolUsuario.ADMIN)
  @ApiOkResponse({ type: CategoriaEstadoRespuestaDto })
  cambiarEstado(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CambiarEstadoCategoriaDto,
  ): Promise<CategoriaEstadoRespuestaDto> {
    return this.categoriasService.cambiarEstado(id, dto.estado);
  }

  @Patch(':id')
  @Roles(RolUsuario.ADMIN)
  @ApiOkResponse({ type: CategoriaRespuestaDto })
  async actualizar(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ActualizarCategoriaDto,
  ): Promise<CategoriaRespuestaDto> {
    return { data: await this.categoriasService.actualizar(id, dto) };
  }
}
