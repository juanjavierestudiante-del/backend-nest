import { Module } from '@nestjs/common';
import { InventarioService } from './inventario.service.js';
import { PedidosController } from './pedidos.controller.js';
import { PedidosService } from './pedidos.service.js';

@Module({
  controllers: [PedidosController],
  providers: [PedidosService, InventarioService],
  exports: [PedidosService, InventarioService],
})
export class PedidosModule {}
