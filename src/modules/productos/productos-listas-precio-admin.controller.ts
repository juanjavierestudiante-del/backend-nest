import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { RolUsuario } from '@prisma/client';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { ActualizarListaPrecioDto } from './dto/actualizar-lista-precio.dto.js';
import { ActualizarPrecioPresentacionDto } from './dto/actualizar-precio-presentacion.dto.js';
import { CambiarEstadoListaPrecioDto } from './dto/cambiar-estado-lista-precio.dto.js';
import { CambiarEstadoPrecioPresentacionDto } from './dto/cambiar-estado-precio-presentacion.dto.js';
import { CrearListaPrecioDto } from './dto/crear-lista-precio.dto.js';
import { CrearPrecioPresentacionDto } from './dto/crear-precio-presentacion.dto.js';
import {
  ListaPrecioRespuestaDto,
  ListasPrecioRespuestaDto,
} from './dto/lista-precio.dto.js';
import {
  PrecioPresentacionRespuestaDto,
  PreciosPresentacionRespuestaDto,
} from './dto/precio-presentacion.dto.js';
import { ProductosService } from './productos.service.js';

/** Secondary price lists of a product and their list x presentation prices. */
@ApiTags('admin/productos-listas-precio')
@ApiBearerAuth()
@Roles(RolUsuario.ADMIN, RolUsuario.EMPLEADO)
@Controller('admin/productos/:id/listas-precio')
export class ProductosListasPrecioAdminController {
  constructor(private readonly productosService: ProductosService) {}

  @Get()
  @ApiOkResponse({ type: ListasPrecioRespuestaDto })
  async listar(@Param('id', ParseIntPipe) id: number): Promise<ListasPrecioRespuestaDto> {
    return { data: await this.productosService.listarListasPrecio(id) };
  }

  @Post()
  @Roles(RolUsuario.ADMIN)
  @ApiCreatedResponse({ type: ListaPrecioRespuestaDto })
  async crear(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CrearListaPrecioDto,
  ): Promise<ListaPrecioRespuestaDto> {
    return { data: await this.productosService.crearListaPrecio(id, dto) };
  }

  @Patch(':idListaPrecio')
  @Roles(RolUsuario.ADMIN)
  @ApiOkResponse({ type: ListaPrecioRespuestaDto })
  async actualizar(
    @Param('id', ParseIntPipe) id: number,
    @Param('idListaPrecio', ParseIntPipe) idListaPrecio: number,
    @Body() dto: ActualizarListaPrecioDto,
  ): Promise<ListaPrecioRespuestaDto> {
    return {
      data: await this.productosService.actualizarListaPrecio(id, idListaPrecio, dto),
    };
  }

  @Patch(':idListaPrecio/estado')
  @Roles(RolUsuario.ADMIN)
  @ApiOkResponse({ type: ListaPrecioRespuestaDto })
  async cambiarEstado(
    @Param('id', ParseIntPipe) id: number,
    @Param('idListaPrecio', ParseIntPipe) idListaPrecio: number,
    @Body() dto: CambiarEstadoListaPrecioDto,
  ): Promise<ListaPrecioRespuestaDto> {
    return {
      data: await this.productosService.cambiarEstadoListaPrecio(id, idListaPrecio, dto),
    };
  }

  @Get(':idListaPrecio/precios')
  @ApiOkResponse({ type: PreciosPresentacionRespuestaDto })
  async listarPrecios(
    @Param('id', ParseIntPipe) id: number,
    @Param('idListaPrecio', ParseIntPipe) idListaPrecio: number,
  ): Promise<PreciosPresentacionRespuestaDto> {
    return {
      data: await this.productosService.listarPreciosPresentacion(id, idListaPrecio),
    };
  }

  @Post(':idListaPrecio/precios')
  @Roles(RolUsuario.ADMIN)
  @ApiCreatedResponse({ type: PrecioPresentacionRespuestaDto })
  async crearPrecio(
    @Param('id', ParseIntPipe) id: number,
    @Param('idListaPrecio', ParseIntPipe) idListaPrecio: number,
    @Body() dto: CrearPrecioPresentacionDto,
  ): Promise<PrecioPresentacionRespuestaDto> {
    return {
      data: await this.productosService.crearPrecioPresentacion(id, idListaPrecio, dto),
    };
  }

  @Patch(':idListaPrecio/precios/:idPrecio')
  @Roles(RolUsuario.ADMIN)
  @ApiOkResponse({ type: PrecioPresentacionRespuestaDto })
  async actualizarPrecio(
    @Param('id', ParseIntPipe) id: number,
    @Param('idListaPrecio', ParseIntPipe) idListaPrecio: number,
    @Param('idPrecio', ParseIntPipe) idPrecio: number,
    @Body() dto: ActualizarPrecioPresentacionDto,
  ): Promise<PrecioPresentacionRespuestaDto> {
    return {
      data: await this.productosService.actualizarPrecioPresentacion(
        id,
        idListaPrecio,
        idPrecio,
        dto,
      ),
    };
  }

  @Patch(':idListaPrecio/precios/:idPrecio/estado')
  @Roles(RolUsuario.ADMIN)
  @ApiOkResponse({ type: PrecioPresentacionRespuestaDto })
  async cambiarEstadoPrecio(
    @Param('id', ParseIntPipe) id: number,
    @Param('idListaPrecio', ParseIntPipe) idListaPrecio: number,
    @Param('idPrecio', ParseIntPipe) idPrecio: number,
    @Body() dto: CambiarEstadoPrecioPresentacionDto,
  ): Promise<PrecioPresentacionRespuestaDto> {
    return {
      data: await this.productosService.cambiarEstadoPrecioPresentacion(
        id,
        idListaPrecio,
        idPrecio,
        dto,
      ),
    };
  }
}
