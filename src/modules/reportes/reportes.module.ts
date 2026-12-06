import { Module } from '@nestjs/common';
import { EstadisticasAdminController } from './estadisticas-admin.controller.js';
import { EstadisticasService } from './estadisticas.service.js';
import { ReportePdfAdminController } from './reporte-pdf-admin.controller.js';
import { ReportePdfService } from './reporte-pdf.service.js';

@Module({
  controllers: [EstadisticasAdminController, ReportePdfAdminController],
  providers: [EstadisticasService, ReportePdfService],
})
export class ReportesModule {}
