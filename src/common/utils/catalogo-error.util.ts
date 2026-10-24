import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

/**
 * Trigger messages that represent a business conflict (HTTP 409).
 */
const MENSAJES_CONFLICTO = [
  'No se puede activar una categoría bajo una categoría inactiva.',
  'Una categoría con productos no admite subcategorías.',
  'Los productos solo pueden colgar de categorías hoja (sin subcategorías).',
  'No se puede activar un producto en una categoría inactiva.',
  'id_atributo_principal es inmutable y no puede modificarse.',
  'El SKU no se puede editar.',
  'El SKU se genera automáticamente; envía "" en lugar de un valor.',
  'Producto sin atributo principal: la variante debe tener id_valor NULL.',
  'Producto con atributo principal: la variante requiere id_valor.',
  'El valor de la variante no pertenece al atributo principal del producto.',
  'id_lista_precio de la variante debe pertenecer al mismo producto.',
  'La lista y la presentación del precio deben pertenecer al mismo producto.',
  'id_lista_principal debe ser una lista del mismo producto.',
  'Variante, presentación y lista de la línea deben pertenecer al mismo producto.',
  'Variante y presentación de la línea del carrito deben pertenecer al mismo producto.',
  'La lista principal no se puede desactivar mientras el producto no esté Inactivo.',
  'La lista principal debe tener precio para toda presentación activa',
  'No se puede activar un registro bajo un producto inactivo o descontinuado.',
  'No se puede activar un precio bajo una lista o presentación inactiva.',
  'El producto solo puede activarse con al menos una presentación activa con precio en la lista principal.',
  'Una variante inactiva solo admite movimientos',
  'movimiento_inventario es inmutable: no admite UPDATE ni DELETE.',
] as const;

/**
 * Trigger messages that represent a bad client payload (HTTP 400).
 */
const MENSAJES_BAD_REQUEST = [
  'atributo tipo TEXTO requiere valor_texto.',
  'atributo tipo NUMERO requiere valor_numero.',
  'atributo tipo BOOLEANO requiere valor_booleano.',
] as const;

const PREFIJO_BORRADO = 'No se permite borrar registros de ';

type ErrorConDetalles = {
  code?: unknown;
  message?: unknown;
  meta?: unknown;
  cause?: unknown;
};

function recolectarMensajes(error: unknown, salida: string[] = [], depth = 0): string[] {
  if (depth > 4 || typeof error !== 'object' || error === null) return salida;

  const actual = error as ErrorConDetalles;
  if (typeof actual.message === 'string') salida.push(actual.message);

  if (typeof actual.meta === 'object' && actual.meta !== null) {
    const meta = actual.meta as { message?: unknown; cause?: unknown };
    if (typeof meta.message === 'string') salida.push(meta.message);
    if (meta.cause !== undefined) recolectarMensajes(meta.cause, salida, depth + 1);
  }

  recolectarMensajes(actual.cause, salida, depth + 1);
  return salida;
}

function codigoPrisma(error: unknown): string | undefined {
  return error instanceof Prisma.PrismaClientKnownRequestError
    ? error.code
    : typeof (error as ErrorConDetalles | null)?.code === 'string'
      ? ((error as ErrorConDetalles).code as string)
      : undefined;
}

/**
 * Maps catalog database errors (unique/FK/trigger) to consistent HTTP errors.
 * Controllers stay free of Prisma-specific error handling.
 */
export function mapCatalogoError(
  error: unknown,
  mensajeDuplicado = 'Ya existe un registro con esos datos.',
): never {
  const mensajes = recolectarMensajes(error);

  const conflicto = MENSAJES_CONFLICTO.find((texto) =>
    mensajes.some((mensaje) => mensaje.includes(texto)),
  );
  if (conflicto) throw new ConflictException(conflicto);

  const badRequest = MENSAJES_BAD_REQUEST.find((texto) =>
    mensajes.some((mensaje) => mensaje.includes(texto)),
  );
  if (badRequest) throw new BadRequestException(badRequest);

  const borrado = mensajes.find((mensaje) => mensaje.includes(PREFIJO_BORRADO));
  if (borrado) {
    const desde = borrado.indexOf(PREFIJO_BORRADO);
    throw new ConflictException(borrado.slice(desde));
  }

  switch (codigoPrisma(error)) {
    case 'P2002':
      throw new ConflictException(mensajeDuplicado);
    case 'P2003':
      throw new BadRequestException('La referencia indicada no existe.');
    case 'P2025':
      throw new NotFoundException('Registro no encontrado.');
    default:
      throw error;
  }
}
