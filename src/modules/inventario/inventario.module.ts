import { Module } from '@nestjs/common';
import { PedidosModule } from '../pedidos/pedidos.module.js';
import { InventarioAdminController } from './inventario-admin.controller.js';
import { InventarioAdminService } from './inventario-admin.service.js';
import { InventarioController } from './inventario.controller.js';

/**
 * Exposes the inventory back office. The service lives in PedidosModule (it is
 * shared with the order flow) and is injected through its exported provider.
 * The admin compatibility controller keeps the panel's richer list/update
 * contract on top of the same stock ledger.
 */
@Module({
  imports: [PedidosModule],
  controllers: [InventarioController, InventarioAdminController],
  providers: [InventarioAdminService],
})
export class InventarioModule {}
