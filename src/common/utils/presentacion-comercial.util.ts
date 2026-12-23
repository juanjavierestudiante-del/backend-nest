import { Prisma } from '@prisma/client';

export interface PresentacionComercial {
  unidadesReferencia: number;
  salto: number;
  minimo: number;
}

/**
 * Same PACK classification used by the frontend: quantities are physical
 * units and both step and minimum must be multiples of the package size.
 */
export function esPresentacionPack(presentacion: PresentacionComercial): boolean {
  const { unidadesReferencia, salto, minimo } = presentacion;
  return (
    Number.isInteger(unidadesReferencia) &&
    Number.isInteger(salto) &&
    Number.isInteger(minimo) &&
    unidadesReferencia > 1 &&
    salto > 0 &&
    minimo > 0 &&
    salto % unidadesReferencia === 0 &&
    minimo % unidadesReferencia === 0
  );
}

/** Informational unit price derived from the commercial price. Never charge from it. */
export function precioUnitarioReferencia(
  precioComercial: Prisma.Decimal | string | number,
  presentacion: PresentacionComercial,
): Prisma.Decimal {
  const precio = new Prisma.Decimal(precioComercial);
  if (!esPresentacionPack(presentacion)) return precio;
  return precio
    .div(presentacion.unidadesReferencia)
    .toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);
}

/** Minimum amount payable to buy a presentation (packs or physical units). */
export function precioMinimoCompraPresentacion(
  precioComercial: Prisma.Decimal | string | number,
  presentacion: PresentacionComercial,
): Prisma.Decimal {
  const precio = new Prisma.Decimal(precioComercial);
  const cantidadMinima = esPresentacionPack(presentacion)
    ? new Prisma.Decimal(presentacion.minimo).div(presentacion.unidadesReferencia)
    : new Prisma.Decimal(presentacion.minimo);
  return precio.times(cantidadMinima);
}
