import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module.js';
import { ProductosAdminController } from './productos-admin.controller.js';
import { ProductosService } from './productos.service.js';

@Module({
  imports: [PrismaModule],
  controllers: [ProductosAdminController],
  providers: [ProductosService],
  exports: [ProductosService],
})
export class ProductosModule {}
