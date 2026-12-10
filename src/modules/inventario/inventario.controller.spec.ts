import { ForbiddenException } from '@nestjs/common';
import { RolUsuario, TipoMovimiento } from '@prisma/client';
import type { InventarioService } from '../pedidos/inventario.service.js';
import { InventarioController } from './inventario.controller.js';

const admin = { sub: 1, email: 'admin@example.com', role: RolUsuario.ADMIN };
const empleado = { sub: 2, email: 'empleado@example.com', role: RolUsuario.EMPLEADO };

function setup() {
  const inventarioService = {
    registrarMovimientoManual: jest.fn().mockResolvedValue({ idMovimiento: 1 }),
  };
  const controller = new InventarioController(
    inventarioService as unknown as InventarioService,
  );
  return { controller, inventarioService };
}

describe('InventarioController permissions', () => {
  it('rejects an EMPLEADO registering an Ajuste', () => {
    const { controller, inventarioService } = setup();

    expect(() =>
      controller.registrar(empleado, {
        idVariante: 1,
        tipo: TipoMovimiento.Ajuste,
        cantidad: 1,
        motivo: 'Ajuste',
      }),
    ).toThrow(ForbiddenException);
    expect(inventarioService.registrarMovimientoManual).not.toHaveBeenCalled();
  });

  it('rejects an EMPLEADO registering a Conteo', () => {
    const { controller, inventarioService } = setup();

    expect(() =>
      controller.registrar(empleado, {
        idVariante: 1,
        tipo: TipoMovimiento.Conteo,
        cantidad: 1,
        motivo: 'Conteo',
      }),
    ).toThrow(ForbiddenException);
    expect(inventarioService.registrarMovimientoManual).not.toHaveBeenCalled();
  });

  it('keeps operational movements available to an EMPLEADO', async () => {
    const { controller, inventarioService } = setup();

    await controller.registrar(empleado, {
      idVariante: 1,
      tipo: TipoMovimiento.Compra,
      cantidad: 5,
    });

    expect(inventarioService.registrarMovimientoManual).toHaveBeenCalledWith(2, {
      idVariante: 1,
      tipo: TipoMovimiento.Compra,
      cantidad: 5,
    });
  });

  it('allows an ADMIN to register an Ajuste or a Conteo', async () => {
    const { controller, inventarioService } = setup();

    await controller.registrar(admin, {
      idVariante: 1,
      tipo: TipoMovimiento.Ajuste,
      cantidad: 1,
      motivo: 'Ajuste',
    });
    await controller.registrar(admin, {
      idVariante: 1,
      tipo: TipoMovimiento.Conteo,
      cantidad: 1,
      motivo: 'Conteo',
    });

    expect(inventarioService.registrarMovimientoManual).toHaveBeenCalledTimes(2);
  });
});
