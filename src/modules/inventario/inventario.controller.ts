import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { RolUsuario, TipoMovimiento } from '@prisma/client';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { PaginacionDto } from '../../common/dto/paginacion.dto.js';
import { InventarioService } from '../pedidos/inventario.service.js';
import { MovimientoManualDto } from '../pedidos/dto/movimiento-manual.dto.js';
import {
  MovimientoDto,
  MovimientosPaginadosDto,
  StockItemDto,
  StockPaginadoDto,
} from './dto/inventario.dto.js';
import { ListarMovimientosDto } from './dto/listar-movimientos.dto.js';

/** Inventory is back-office only: ADMIN and EMPLEADO for every route. */
@ApiTags('inventario')
@Controller('inventario')
@Roles(RolUsuario.ADMIN, RolUsuario.EMPLEADO)
export class InventarioController {
  constructor(private readonly inventarioService: InventarioService) {}

  @Post('movimientos')
  @ApiCreatedResponse({ type: MovimientoDto })
  registrar(@CurrentUser() user: AuthUser, @Body() dto: MovimientoManualDto) {
    const requiereAdmin =
      dto.tipo === TipoMovimiento.Ajuste || dto.tipo === TipoMovimiento.Conteo;
    if (requiereAdmin && user.role !== RolUsuario.ADMIN) {
      throw new ForbiddenException(
        'Solo un administrador puede registrar ajustes o conteos.',
      );
    }
    return this.inventarioService.registrarMovimientoManual(user.sub, dto);
  }

  @Get('stock')
  @ApiOkResponse({ type: StockPaginadoDto })
  listarStock(@Query() paginacion: PaginacionDto) {
    return this.inventarioService.listarStock(paginacion);
  }

  @Get('stock/:idVariante')
  @ApiOkResponse({ type: StockItemDto })
  obtenerStock(@Param('idVariante', ParseIntPipe) idVariante: number) {
    return this.inventarioService.obtenerStock(idVariante);
  }

  @Get('movimientos')
  @ApiOkResponse({ type: MovimientosPaginadosDto })
  listarMovimientos(@Query() filtro: ListarMovimientosDto) {
    return this.inventarioService.listarMovimientos(filtro);
  }
}
