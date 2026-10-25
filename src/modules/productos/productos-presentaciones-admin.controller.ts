import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { RolUsuario } from '@prisma/client';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { ActualizarPresentacionDto } from './dto/actualizar-presentacion.dto.js';
import { CambiarEstadoPresentacionDto } from './dto/cambiar-estado-presentacion.dto.js';
import { CrearPresentacionDto } from './dto/crear-presentacion.dto.js';
import { PresentacionRespuestaDto, PresentacionesRespuestaDto } from './dto/presentacion.dto.js';
import { ProductosService } from './productos.service.js';

/** Presentations of a product with their principal-list price. */
@ApiTags('admin/productos-presentaciones')
@ApiBearerAuth()
@Roles(RolUsuario.ADMIN, RolUsuario.EMPLEADO)
@Controller('admin/productos/:id/presentaciones')
export class ProductosPresentacionesAdminController {
  constructor(private readonly productosService: ProductosService) {}

  @Get()
  @ApiOkResponse({ type: PresentacionesRespuestaDto })
  async listar(@Param('id', ParseIntPipe) id: number): Promise<PresentacionesRespuestaDto> {
    return { data: await this.productosService.listarPresentaciones(id) };
  }

  @Post()
  @Roles(RolUsuario.ADMIN)
  @ApiCreatedResponse({ type: PresentacionRespuestaDto })
  async crear(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CrearPresentacionDto,
  ): Promise<PresentacionRespuestaDto> {
    return { data: await this.productosService.crearPresentacion(id, dto) };
  }

  @Patch(':idPresentacion')
  @Roles(RolUsuario.ADMIN)
  @ApiOkResponse({ type: PresentacionRespuestaDto })
  async actualizar(
    @Param('id', ParseIntPipe) id: number,
    @Param('idPresentacion', ParseIntPipe) idPresentacion: number,
    @Body() dto: ActualizarPresentacionDto,
  ): Promise<PresentacionRespuestaDto> {
    return {
      data: await this.productosService.actualizarPresentacion(id, idPresentacion, dto),
    };
  }

  @Patch(':idPresentacion/estado')
  @Roles(RolUsuario.ADMIN)
  @ApiOkResponse({ type: PresentacionRespuestaDto })
  async cambiarEstado(
    @Param('id', ParseIntPipe) id: number,
    @Param('idPresentacion', ParseIntPipe) idPresentacion: number,
    @Body() dto: CambiarEstadoPresentacionDto,
  ): Promise<PresentacionRespuestaDto> {
    return {
      data: await this.productosService.cambiarEstadoPresentacion(id, idPresentacion, dto),
    };
  }
}
