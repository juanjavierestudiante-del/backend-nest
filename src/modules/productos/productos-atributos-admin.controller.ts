import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { RolUsuario } from '@prisma/client';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { CambiarEstadoDto } from '../../common/dto/cambiar-estado.dto.js';
import { ActualizarProductoAtributoDto } from './dto/actualizar-producto-atributo.dto.js';
import { CrearProductoAtributoDto } from './dto/crear-producto-atributo.dto.js';
import {
  ProductoAtributoRespuestaDto,
  ProductosAtributosRespuestaDto,
} from './dto/producto-atributo.dto.js';
import { ProductosService } from './productos.service.js';

/** Secondary attributes of a product. EMPLEADO can read; only ADMIN can write. */
@ApiTags('admin/productos-atributos')
@ApiBearerAuth()
@Roles(RolUsuario.ADMIN, RolUsuario.EMPLEADO)
@Controller('admin/productos/:id/atributos')
export class ProductosAtributosAdminController {
  constructor(private readonly productosService: ProductosService) {}

  @Get()
  @ApiOkResponse({ type: ProductosAtributosRespuestaDto })
  async listar(
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ProductosAtributosRespuestaDto> {
    return { data: await this.productosService.listarAtributos(id) };
  }

  @Post()
  @Roles(RolUsuario.ADMIN)
  @ApiCreatedResponse({ type: ProductoAtributoRespuestaDto })
  async crear(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CrearProductoAtributoDto,
  ): Promise<ProductoAtributoRespuestaDto> {
    return { data: await this.productosService.crearAtributo(id, dto) };
  }

  @Patch(':idAtributo')
  @Roles(RolUsuario.ADMIN)
  @ApiOkResponse({ type: ProductoAtributoRespuestaDto })
  async actualizar(
    @Param('id', ParseIntPipe) id: number,
    @Param('idAtributo', ParseIntPipe) idAtributo: number,
    @Body() dto: ActualizarProductoAtributoDto,
  ): Promise<ProductoAtributoRespuestaDto> {
    return { data: await this.productosService.actualizarAtributo(id, idAtributo, dto) };
  }

  @Patch(':idAtributo/estado')
  @Roles(RolUsuario.ADMIN)
  @ApiOkResponse({ type: ProductoAtributoRespuestaDto })
  async cambiarEstado(
    @Param('id', ParseIntPipe) id: number,
    @Param('idAtributo', ParseIntPipe) idAtributo: number,
    @Body() dto: CambiarEstadoDto,
  ): Promise<ProductoAtributoRespuestaDto> {
    return {
      data: await this.productosService.cambiarEstadoAtributo(id, idAtributo, dto.estado),
    };
  }
}
