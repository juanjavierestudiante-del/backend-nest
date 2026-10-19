import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { RolUsuario } from '@prisma/client';
import type { AuthUser } from '../../common/decorators/current-user.decorator.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { PaginacionDto } from '../../common/dto/paginacion.dto.js';
import { CancelarPedidoDto } from './dto/cancelar-pedido.dto.js';
import { CrearPedidoDto } from './dto/crear-pedido.dto.js';
import { ListarPedidosAdminDto } from './dto/listar-pedidos.dto.js';
import { PedidoDto, PedidosAdminPaginadosDto, PedidosPaginadosDto } from './dto/pedido.dto.js';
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

  // Admin-wide listing. Declared before ':id' so it is not captured.
  @Get()
  @Roles(RolUsuario.ADMIN, RolUsuario.EMPLEADO)
  @ApiOkResponse({ type: PedidosAdminPaginadosDto })
  listarAdmin(@Query() filtro: ListarPedidosAdminDto) {
    return this.pedidosService.listarPedidosAdmin(filtro);
  }

  // Declared before ':id' so "mios" is not captured as an id.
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

  // No @Roles: the role rules (CLIENTE only their own PENDIENTE order;
  // ADMIN/EMPLEADO any PENDIENTE or CONFIRMADO) live in the service.
  @Patch(':id/cancelar')
  @ApiOkResponse({ type: PedidoDto })
  cancelar(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CancelarPedidoDto,
  ) {
    return this.pedidosService.cancelarPedido(id, user.sub, dto, {
      soloPendiente: user.role === RolUsuario.CLIENTE,
    });
  }

  @Patch(':id/confirmar')
  @Roles(RolUsuario.ADMIN, RolUsuario.EMPLEADO)
  @ApiOkResponse({ type: PedidoDto })
  confirmar(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    return this.pedidosService.confirmarPedido(id, user.sub);
  }

  @Patch(':id/entregar')
  @Roles(RolUsuario.ADMIN, RolUsuario.EMPLEADO)
  @ApiOkResponse({ type: PedidoDto })
  entregar(@Param('id', ParseIntPipe) id: number) {
    return this.pedidosService.entregarPedido(id);
  }
}
