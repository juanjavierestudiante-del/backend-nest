import { RolUsuario } from '@prisma/client';
import { ROLES_KEY } from '../../common/decorators/roles.decorator.js';
import { InventarioAdminController } from './inventario-admin.controller.js';

describe('InventarioAdminController permissions', () => {
  it('allows ADMIN and EMPLEADO to read the inventory panel', () => {
    expect(Reflect.getMetadata(ROLES_KEY, InventarioAdminController)).toEqual([
      RolUsuario.ADMIN,
      RolUsuario.EMPLEADO,
    ]);
  });

  it('reserves absolute updates and adjustments to ADMIN', () => {
    expect(
      Reflect.getMetadata(ROLES_KEY, InventarioAdminController.prototype.actualizar),
    ).toEqual([RolUsuario.ADMIN]);
    expect(
      Reflect.getMetadata(ROLES_KEY, InventarioAdminController.prototype.ajustar),
    ).toEqual([RolUsuario.ADMIN]);
  });
});
