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
} from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { RolUsuario } from '@prisma/client';
import type { AuthUser } from '../../common/decorators/current-user.decorator.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { CarritoService } from './carrito.service.js';
import { ActualizarItemCarritoDto } from './dto/actualizar-item.dto.js';
import { AgregarItemCarritoDto } from './dto/agregar-item.dto.js';
import { CarritoCountDto, CarritoDto } from './dto/carrito.dto.js';

/** Cart reads. Only CLIENTE may use the cart; ADMIN/EMPLEADO get 403. */
@ApiTags('carrito')
@ApiBearerAuth()
@Roles(RolUsuario.CLIENTE)
@Controller('carrito')
export class CarritoController {
  constructor(private readonly carritoService: CarritoService) {}

  @Get('count')
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @ApiOkResponse({ type: CarritoCountDto })
  contar(@CurrentUser() user: AuthUser): Promise<CarritoCountDto> {
    return this.carritoService.contar(user.sub);
  }

  @Get()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOkResponse({ type: CarritoDto })
  obtener(@CurrentUser() user: AuthUser): Promise<CarritoDto> {
    return this.carritoService.obtener(user.sub);
  }

  @Post('items')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOkResponse({ type: CarritoDto })
  agregar(
    @CurrentUser() user: AuthUser,
    @Body() dto: AgregarItemCarritoDto,
  ): Promise<CarritoDto> {
    return this.carritoService.agregarItem(user.sub, dto);
  }

  @Patch('items/:idDetalle')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOkResponse({ type: CarritoDto })
  actualizar(
    @CurrentUser() user: AuthUser,
    @Param('idDetalle', ParseIntPipe) idDetalle: number,
    @Body() dto: ActualizarItemCarritoDto,
  ): Promise<CarritoDto> {
    return this.carritoService.actualizarCantidad(user.sub, idDetalle, dto);
  }
}
