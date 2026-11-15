import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { RolUsuario } from '@prisma/client';
import type { AuthUser } from '../../common/decorators/current-user.decorator.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { CarritoService } from './carrito.service.js';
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
}
