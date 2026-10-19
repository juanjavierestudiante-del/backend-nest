import { Controller, Get, Param, ParseIntPipe, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../../common/decorators/current-user.decorator.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { PaginacionDto } from '../../common/dto/paginacion.dto.js';
import { PedidoDto, PedidosPaginadosDto } from './dto/pedido.dto.js';
import { PedidosService } from './pedidos.service.js';

@ApiTags('pedidos')
@ApiBearerAuth()
@Controller('pedidos')
export class PedidosController {
  constructor(private readonly pedidosService: PedidosService) {}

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
