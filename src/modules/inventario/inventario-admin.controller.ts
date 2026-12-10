import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { RolUsuario } from '@prisma/client';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { PaginacionDto } from '../../common/dto/paginacion.dto.js';
import {
  ActualizarStockAdminDto,
  AjustarStockAdminDto,
} from './dto/inventario-admin.dto.js';
import { InventarioAdminService } from './inventario-admin.service.js';

@ApiTags('inventario-admin')
@ApiBearerAuth()
@Roles(RolUsuario.ADMIN, RolUsuario.EMPLEADO)
@Controller('admin/inventario')
export class InventarioAdminController {
  constructor(private readonly inventarioAdminService: InventarioAdminService) {}

  @Get()
  @ApiOkResponse()
  listar(@Query() paginacion: PaginacionDto) {
    return this.inventarioAdminService.listar(paginacion);
  }

  @Get('alertas')
  @ApiOkResponse()
  alertas() {
    return this.inventarioAdminService.alertas();
  }

  @Get(':idVariante/historial')
  @ApiOkResponse()
  historial(@Param('idVariante', ParseIntPipe) idVariante: number) {
    return this.inventarioAdminService.historial(idVariante);
  }

  @Put(':idVariante')
  @Roles(RolUsuario.ADMIN)
  @ApiOkResponse()
  actualizar(
    @Param('idVariante', ParseIntPipe) idVariante: number,
    @CurrentUser() user: AuthUser,
    @Body() dto: ActualizarStockAdminDto,
  ) {
    return this.inventarioAdminService.actualizar(idVariante, user.sub, dto);
  }

  @Patch(':idVariante/ajustar')
  @Roles(RolUsuario.ADMIN)
  @ApiOkResponse()
  ajustar(
    @Param('idVariante', ParseIntPipe) idVariante: number,
    @CurrentUser() user: AuthUser,
    @Body() dto: AjustarStockAdminDto,
  ) {
    return this.inventarioAdminService.ajustar(idVariante, user.sub, dto);
  }
}
