import { Module } from '@nestjs/common';
import { AtributosAdminController } from './atributos-admin.controller.js';
import { AtributosService } from './atributos.service.js';

@Module({
  controllers: [AtributosAdminController],
  providers: [AtributosService],
})
export class AtributosModule {}
