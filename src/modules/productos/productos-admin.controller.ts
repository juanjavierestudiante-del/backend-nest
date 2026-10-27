import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { RolUsuario } from '@prisma/client';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { ActualizarProductoDto } from './dto/actualizar-producto.dto.js';
import { CambiarEstadoProductoDto } from './dto/cambiar-estado-producto.dto.js';
import { CrearProductoDto } from './dto/crear-producto.dto.js';
import { ListarProductosAdminDto } from './dto/listar-productos-admin.dto.js';
import { ProductoAdminDto, ProductoAdminListadoDto } from './dto/producto.dto.js';
import { ProductosService } from './productos.service.js';

export class ProductoRespuestaDto {
  data!: ProductoAdminDto;
}

@ApiTags('admin/productos')
@ApiBearerAuth()
@Roles(RolUsuario.ADMIN, RolUsuario.EMPLEADO)
@Controller('admin/productos')
export class ProductosAdminController {
  constructor(private readonly productosService: ProductosService) {}

  @Get()
  @ApiOkResponse({ type: ProductoAdminListadoDto })
  listar(@Query() paginacion: ListarProductosAdminDto): Promise<ProductoAdminListadoDto> {
    return this.productosService.listarAdmin(paginacion);
  }

  @Get(':id')
  @ApiOkResponse({ type: ProductoRespuestaDto })
  async obtenerPorId(@Param('id', ParseIntPipe) id: number): Promise<ProductoRespuestaDto> {
    const data = await this.productosService.obtenerAdminPorId(id);
    return { data };
  }

  @Post()
  @Roles(RolUsuario.ADMIN)
  @HttpCode(HttpStatus.CREATED)
  @ApiCreatedResponse({ type: ProductoRespuestaDto })
  async crear(@Body() dto: CrearProductoDto): Promise<ProductoRespuestaDto> {
    const data = await this.productosService.crear(dto);
    return { data };
  }

  @Patch(':id')
  @Roles(RolUsuario.ADMIN)
  @ApiOkResponse({ type: ProductoRespuestaDto })
  async actualizar(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ActualizarProductoDto,
  ): Promise<ProductoRespuestaDto> {
    const data = await this.productosService.actualizar(id, dto);
    return { data };
  }

  @Patch(':id/estado')
  @Roles(RolUsuario.ADMIN)
  @ApiOkResponse({ type: ProductoRespuestaDto })
  async cambiarEstado(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CambiarEstadoProductoDto,
    @CurrentUser() user: AuthUser,
  ): Promise<ProductoRespuestaDto> {
    const data = await this.productosService.cambiarEstadoProducto(id, dto, user.sub);
    return { data };
  }
}
