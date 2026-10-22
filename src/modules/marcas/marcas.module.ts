import { Module } from '@nestjs/common';
import { MarcasAdminController } from './marcas-admin.controller.js';
import { MarcasPublicController } from './marcas-public.controller.js';
import { MarcasService } from './marcas.service.js';

@Module({
  controllers: [MarcasPublicController, MarcasAdminController],
  providers: [MarcasService],
})
export class MarcasModule {}
