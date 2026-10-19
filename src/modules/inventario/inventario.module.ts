import { Module } from '@nestjs/common';
import { PedidosModule } from '../pedidos/pedidos.module.js';
import { InventarioController } from './inventario.controller.js';

/**
 * Exposes the inventory back office. The service lives in PedidosModule (it is
 * shared with the order flow) and is injected through its exported provider.
 */
@Module({
  imports: [PedidosModule],
  controllers: [InventarioController],
})
export class InventarioModule {}
