import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module.js';
import { ProductosAtributosAdminController } from './productos-atributos-admin.controller.js';
import { ProductosPresentacionesAdminController } from './productos-presentaciones-admin.controller.js';
import { ProductosAdminController } from './productos-admin.controller.js';
import { ProductosService } from './productos.service.js';

@Module({
  imports: [PrismaModule],
  controllers: [
    ProductosAdminController,
    ProductosAtributosAdminController,
    ProductosPresentacionesAdminController,
  ],
  providers: [ProductosService],
  exports: [ProductosService],
})
export class ProductosModule {}
