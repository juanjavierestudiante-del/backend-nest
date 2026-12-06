import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { RolUsuario } from '@prisma/client';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { EstadisticasVentasDto } from './dto/estadisticas.dto.js';
import { RangoFechasDto } from './dto/rango-fechas.dto.js';
import { EstadisticasService } from './estadisticas.service.js';

@ApiTags('reportes-admin')
@ApiBearerAuth()
@Roles(RolUsuario.ADMIN, RolUsuario.EMPLEADO)
@Controller('admin/estadisticas')
export class EstadisticasAdminController {
  constructor(private readonly estadisticasService: EstadisticasService) {}

  @Get('ventas')
  @ApiOkResponse({ type: EstadisticasVentasDto })
  ventas(@Query() query: RangoFechasDto): Promise<EstadisticasVentasDto> {
    return this.estadisticasService.obtenerVentas(query);
  }
}
