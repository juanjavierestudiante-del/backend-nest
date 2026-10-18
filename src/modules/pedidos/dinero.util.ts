import { Prisma } from '@prisma/client';

const PASO = new Prisma.Decimal('0.10');

/**
 * Line total = cantidad * precio_unitario, rounded UP to the next multiple of
 * 0.10 Bs, applied once per line (see docs/schema-final.prisma business rules).
 * Always operate with Prisma.Decimal: never float.
 */
export function calcularTotalLinea(
  cantidad: number,
  precioUnitario: Prisma.Decimal | string | number,
): Prisma.Decimal {
  const bruto = new Prisma.Decimal(precioUnitario).times(cantidad);
  return bruto.dividedBy(PASO).ceil().times(PASO);
}
