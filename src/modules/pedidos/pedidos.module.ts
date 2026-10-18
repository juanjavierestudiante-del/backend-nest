import { Module } from '@nestjs/common';
import { InventarioService } from './inventario.service.js';
import { PedidosService } from './pedidos.service.js';

@Module({
  providers: [PedidosService, InventarioService],
  exports: [PedidosService, InventarioService],
})
export class PedidosModule {}
