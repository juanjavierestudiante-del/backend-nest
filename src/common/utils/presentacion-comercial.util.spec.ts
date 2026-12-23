import { Prisma } from '@prisma/client';
import {
  esPresentacionPack,
  precioMinimoCompraPresentacion,
  precioUnitarioReferencia,
} from './presentacion-comercial.util.js';
import { calcularTotalLinea } from '../../modules/pedidos/dinero.util.js';

describe('presentacion comercial', () => {
  it('clasifica PACK con la misma regla que el frontend', () => {
    expect(
      esPresentacionPack({ unidadesReferencia: 12, salto: 12, minimo: 12 }),
    ).toBe(true);
    expect(
      esPresentacionPack({ unidadesReferencia: 100, salto: 100, minimo: 200 }),
    ).toBe(true);
    expect(
      esPresentacionPack({ unidadesReferencia: 100, salto: 10, minimo: 20 }),
    ).toBe(false);
    expect(
      esPresentacionPack({ unidadesReferencia: 1, salto: 1, minimo: 1 }),
    ).toBe(false);
  });

  it('calcula el precio unitario de referencia con 4 decimales', () => {
    const pack12 = { unidadesReferencia: 12, salto: 12, minimo: 12 };
    const pack50 = { unidadesReferencia: 50, salto: 50, minimo: 50 };
    const pack100 = { unidadesReferencia: 100, salto: 100, minimo: 100 };
    const pack3 = { unidadesReferencia: 3, salto: 3, minimo: 3 };

    expect(precioUnitarioReferencia('8', pack12).toFixed(4)).toBe('0.6667');
    expect(precioUnitarioReferencia('25', pack50).toFixed(4)).toBe('0.5000');
    expect(precioUnitarioReferencia('37', pack100).toFixed(4)).toBe('0.3700');
    expect(precioUnitarioReferencia('10', pack3).toFixed(4)).toBe('3.3333');
  });

  it('calcula el mínimo de compra de la presentación', () => {
    const pack12 = { unidadesReferencia: 12, salto: 12, minimo: 12 };
    const pack100Dos = { unidadesReferencia: 100, salto: 100, minimo: 200 };
    const tier = { unidadesReferencia: 1, salto: 12, minimo: 12 };

    expect(precioMinimoCompraPresentacion('8.16', pack12).toFixed(2)).toBe('8.16');
    expect(precioMinimoCompraPresentacion('37', pack100Dos).toFixed(2)).toBe('74.00');
    expect(precioMinimoCompraPresentacion('0.68', tier).toFixed(2)).toBe('8.16');
  });

  it('calcula totales PACK desde el precio comercial con un solo redondeo', () => {
    const pack12 = { unidadesReferencia: 12, salto: 12, minimo: 12 };
    const pack3 = { unidadesReferencia: 3, salto: 3, minimo: 3 };
    const unit = { unidadesReferencia: 1, salto: 1, minimo: 1 };

    expect(calcularTotalLinea(12, new Prisma.Decimal('8'), pack12).toFixed(2)).toBe('8.00');
    expect(calcularTotalLinea(24, new Prisma.Decimal('8'), pack12).toFixed(2)).toBe('16.00');
    expect(calcularTotalLinea(36, new Prisma.Decimal('8'), pack12).toFixed(2)).toBe('24.00');
    expect(calcularTotalLinea(3, new Prisma.Decimal('10'), pack3).toFixed(2)).toBe('10.00');
    expect(calcularTotalLinea(3, new Prisma.Decimal('1.13'), unit).toFixed(2)).toBe('3.40');
  });
});
