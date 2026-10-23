import { Module } from '@nestjs/common';
import { EntregaAdminController } from './entrega-admin.controller.js';
import { EntregaPublicController } from './entrega-public.controller.js';
import { EntregaService } from './entrega.service.js';

@Module({
  controllers: [EntregaPublicController, EntregaAdminController],
  providers: [EntregaService],
})
export class EntregaModule {}
