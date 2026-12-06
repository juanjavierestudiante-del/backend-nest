import { Controller, Get, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiProduces, ApiTags } from '@nestjs/swagger';
import { RolUsuario } from '@prisma/client';
import type { Response } from 'express';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { RangoFechasDto } from './dto/rango-fechas.dto.js';
import { ReportePdfService } from './reporte-pdf.service.js';

@ApiTags('reportes-admin')
@ApiBearerAuth()
@Roles(RolUsuario.ADMIN, RolUsuario.EMPLEADO)
@Controller('admin/reportes')
export class ReportePdfAdminController {
  constructor(private readonly reportePdfService: ReportePdfService) {}

  @Get('pedidos.pdf')
  @ApiProduces('application/pdf')
  async pedidos(@Query() query: RangoFechasDto, @Res() res: Response): Promise<void> {
    const pdf = await this.reportePdfService.generarPedidos(query);
    const nombre = `pedidos-${new Date().toISOString().slice(0, 10)}.pdf`;
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${nombre}"`,
      'Content-Length': pdf.length,
    });
    res.end(pdf);
  }
}
