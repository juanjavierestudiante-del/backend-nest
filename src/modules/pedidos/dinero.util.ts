import { Prisma } from '@prisma/client';
import {
  esPresentacionPack,
  type PresentacionComercial,
} from '../../common/utils/presentacion-comercial.util.js';

const PASO = new Prisma.Decimal('0.10');

/**
 * Line total = commercial total rounded UP to the next multiple of 0.10 Bs,
 * applied once per line. For PACK presentations the commercial price is per
 * package, so physical units are divided by unidadesReferencia first.
 * Always operate with Prisma.Decimal: never float.
 */
export function calcularTotalLinea(
  cantidad: number,
  precioComercial: Prisma.Decimal | string | number,
  presentacion?: PresentacionComercial | null,
): Prisma.Decimal {
  const precio = new Prisma.Decimal(precioComercial);
  const bruto =
    presentacion && esPresentacionPack(presentacion)
      ? new Prisma.Decimal(cantidad).div(presentacion.unidadesReferencia).times(precio)
      : new Prisma.Decimal(cantidad).times(precio);
  return bruto.dividedBy(PASO).ceil().times(PASO);
}
