import { Module } from '@nestjs/common';
import { CategoriasAdminController } from './categorias-admin.controller.js';
import { CategoriasPublicController } from './categorias-public.controller.js';
import { CategoriasService } from './categorias.service.js';

@Module({
  controllers: [CategoriasPublicController, CategoriasAdminController],
  providers: [CategoriasService],
})
export class CategoriasModule {}
