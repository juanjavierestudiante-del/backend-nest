import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { RolUsuario } from '@prisma/client';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { AccessLogService } from './access-log.service.js';
import { ListarAccesosDto } from './dto/listar-accesos.dto.js';
import { AccesosPaginadosDto } from './dto/registro-acceso.dto.js';

/** Read-only access log for the ADMIN role. */
@ApiTags('auditoria-admin')
@ApiBearerAuth()
@Roles(RolUsuario.ADMIN)
@Controller('admin/accesos')
export class AccessLogAdminController {
  constructor(private readonly accessLogService: AccessLogService) {}

  @Get()
  @ApiOkResponse({ type: AccesosPaginadosDto })
  listar(@Query() query: ListarAccesosDto): Promise<AccesosPaginadosDto> {
    return this.accessLogService.listar(query);
  }
}
