import { Body, Controller, Get, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { RolUsuario } from '@prisma/client';
import type { AuthUser } from '../../common/decorators/current-user.decorator.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { PaginacionDto } from '../../common/dto/paginacion.dto.js';
import { CrearPedidoDto } from './dto/crear-pedido.dto.js';
import { PedidoDto, PedidosPaginadosDto } from './dto/pedido.dto.js';
import { PedidosService } from './pedidos.service.js';

@ApiTags('pedidos')
@ApiBearerAuth()
@Controller('pedidos')
export class PedidosController {
  constructor(private readonly pedidosService: PedidosService) {}

  @Post()
  @Roles(RolUsuario.CLIENTE)
  @Throttle({ default: { limit: 20, ttl: 3_600_000 } })
  @ApiCreatedResponse({ type: PedidoDto })
  crear(@CurrentUser() user: AuthUser, @Body() dto: CrearPedidoDto) {
    return this.pedidosService.crearPedido(user.sub, dto);
  }

  // Declared before ':id' so "mios" is not captured as an id. GET /pedidos
  // stays unimplemented; that will be the admin listing (PASO 4).
  @Get('mios')
  @ApiOkResponse({ type: PedidosPaginadosDto })
  listar(@CurrentUser() user: AuthUser, @Query() paginacion: PaginacionDto) {
    return this.pedidosService.listarPedidosDeUsuario(user.sub, paginacion);
  }

  @Get(':id')
  @ApiOkResponse({ type: PedidoDto })
  obtener(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    return this.pedidosService.obtenerPedido(id, user);
  }
}
