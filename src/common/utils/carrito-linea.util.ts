import { BadRequestException, ConflictException } from '@nestjs/common';
import { EstadoGenerico, EstadoProducto, Prisma } from '@prisma/client';

/**
 * Minimal snapshot of a cart line and its catalog parents. Callers can build it
 * from a Prisma include or from a flat query; the validator stays pure so the
 * cart and order-creation paths reject exactly the same lines.
 */
export interface LineaCarritoValidable {
  cantidad: number;
  presentacion: {
    idPresentacion: number;
    idProducto: number;
    nombre: string;
    salto: number;
    minimo: number;
    estado: EstadoGenerico;
  };
  variante: {
    idVariante: number;
    idProducto: number;
    sku: string;
    idListaPrecio: number;
    estado: EstadoGenerico;
  };
  producto: {
    idProducto: number;
    nombre: string;
    estado: EstadoProducto;
  };
  categoria: {
    idCategoria: number;
    estado: EstadoGenerico;
  };
  listaPrecio: {
    idListaPrecio: number;
    idProducto: number;
    nombre: string;
    estado: EstadoGenerico;
  };
  precio: {
    precioUnitario: Prisma.Decimal;
    precioComercial?: Prisma.Decimal;
    estado: EstadoGenerico;
  } | null;
}

/**
 * A line quantity must be positive, a multiple of the presentation step and
 * never below its minimum. Shared by cart writes, order creation and order
 * confirmation so every path applies the same rule.
 */
export function validarCantidad(
  cantidad: number,
  salto: number,
  minimo: number,
  etiqueta: string,
): void {
  if (cantidad <= 0 || cantidad % salto !== 0 || cantidad < minimo) {
    throw new BadRequestException(
      `La cantidad de ${etiqueta} debe ser múltiplo de ${salto} y al menos ${minimo}.`,
    );
  }
}

/**
 * Validates that a cart/order line is still purchasable and returns its active
 * unit price. State problems are 409 because the resources exist but are no
 * longer available; invalid quantities stay 400.
 */
export function validarLineaCarrito(linea: LineaCarritoValidable): Prisma.Decimal {
  const { presentacion, variante, producto, categoria, listaPrecio, precio } = linea;

  validarCantidad(linea.cantidad, presentacion.salto, presentacion.minimo, presentacion.nombre);

  if (variante.idProducto !== presentacion.idProducto) {
    throw new ConflictException(
      'Variante y presentación de la línea del carrito deben pertenecer al mismo producto.',
    );
  }
  if (producto.idProducto !== presentacion.idProducto) {
    throw new ConflictException('La presentación no pertenece al producto de la línea del carrito.');
  }
  if (listaPrecio.idProducto !== producto.idProducto) {
    throw new ConflictException('La lista de precios no pertenece al producto de la línea del carrito.');
  }
  if (presentacion.estado !== EstadoGenerico.Activo) {
    throw new ConflictException(`La presentación ${presentacion.nombre} no está activa.`);
  }
  if (variante.estado !== EstadoGenerico.Activo) {
    throw new ConflictException(`La variante ${variante.sku} no está activa.`);
  }
  if (producto.estado !== EstadoProducto.Activo) {
    throw new ConflictException(`El producto ${producto.nombre} no está activo.`);
  }
  if (categoria.estado !== EstadoGenerico.Activo) {
    throw new ConflictException(`La categoría del producto ${producto.nombre} no está activa.`);
  }
  if (listaPrecio.estado !== EstadoGenerico.Activo) {
    throw new ConflictException(`La lista ${listaPrecio.nombre} no está activa.`);
  }
  if (!precio || precio.estado !== EstadoGenerico.Activo) {
    throw new ConflictException(`No disponible para este color: ${presentacion.nombre}.`);
  }

  return precio.precioUnitario;
}
