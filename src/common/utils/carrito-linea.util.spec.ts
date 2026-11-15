import { BadRequestException, ConflictException } from '@nestjs/common';
import { EstadoGenerico, EstadoProducto, Prisma } from '@prisma/client';
import {
  type LineaCarritoValidable,
  validarLineaCarrito,
} from './carrito-linea.util.js';

function lineaBase(): LineaCarritoValidable {
  return {
    cantidad: 3,
    presentacion: {
      idPresentacion: 20,
      idProducto: 1,
      nombre: 'Unidad',
      salto: 1,
      minimo: 1,
      estado: EstadoGenerico.Activo,
    },
    variante: {
      idVariante: 10,
      idProducto: 1,
      sku: 'P00001-001',
      idListaPrecio: 30,
      estado: EstadoGenerico.Activo,
    },
    producto: {
      idProducto: 1,
      nombre: 'Globos',
      estado: EstadoProducto.Activo,
    },
    categoria: {
      idCategoria: 40,
      estado: EstadoGenerico.Activo,
    },
    listaPrecio: {
      idListaPrecio: 30,
      idProducto: 1,
      nombre: 'Principal',
      estado: EstadoGenerico.Activo,
    },
    precio: {
      precioUnitario: new Prisma.Decimal('10.0000'),
      estado: EstadoGenerico.Activo,
    },
  };
}

describe('validarLineaCarrito', () => {
  it('devuelve el precio unitario de una línea válida', () => {
    const precio = validarLineaCarrito(lineaBase());

    expect(precio.toString()).toBe('10');
  });

  it.each([
    ['cero', 0],
    ['negativa', -1],
    ['no múltiplo del salto', 4],
    ['menor que el mínimo', 2],
  ])('rechaza cantidad %s con 400', (_caso, cantidad) => {
    const linea = lineaBase();
    linea.cantidad = cantidad;
    linea.presentacion.salto = 3;
    linea.presentacion.minimo = 3;

    expect(() => validarLineaCarrito(linea)).toThrow(BadRequestException);
  });

  it('rechaza una presentación inactiva con 409', () => {
    const linea = lineaBase();
    linea.presentacion.estado = EstadoGenerico.Inactivo;

    expect(() => validarLineaCarrito(linea)).toThrow(ConflictException);
  });

  it('rechaza una variante inactiva con 409', () => {
    const linea = lineaBase();
    linea.variante.estado = EstadoGenerico.Inactivo;

    expect(() => validarLineaCarrito(linea)).toThrow(ConflictException);
  });

  it('rechaza un producto inactivo con 409', () => {
    const linea = lineaBase();
    linea.producto.estado = EstadoProducto.Inactivo;

    expect(() => validarLineaCarrito(linea)).toThrow(ConflictException);
  });

  it('rechaza una categoría inactiva con 409', () => {
    const linea = lineaBase();
    linea.categoria.estado = EstadoGenerico.Inactivo;

    expect(() => validarLineaCarrito(linea)).toThrow(ConflictException);
  });

  it('rechaza una lista de precios inactiva con 409', () => {
    const linea = lineaBase();
    linea.listaPrecio.estado = EstadoGenerico.Inactivo;

    expect(() => validarLineaCarrito(linea)).toThrow(ConflictException);
  });

  it('rechaza una línea sin precio con 409', () => {
    const linea = lineaBase();
    linea.precio = null;

    expect(() => validarLineaCarrito(linea)).toThrow(ConflictException);
  });

  it('rechaza un precio inactivo con 409', () => {
    const linea = lineaBase();
    linea.precio!.estado = EstadoGenerico.Inactivo;

    expect(() => validarLineaCarrito(linea)).toThrow(ConflictException);
  });

  it('rechaza variante y presentación de productos distintos con 409', () => {
    const linea = lineaBase();
    linea.variante.idProducto = 2;

    expect(() => validarLineaCarrito(linea)).toThrow(ConflictException);
  });

  it('rechaza una presentación que no pertenece al producto con 409', () => {
    const linea = lineaBase();
    linea.producto.idProducto = 2;

    expect(() => validarLineaCarrito(linea)).toThrow(ConflictException);
  });

  it('rechaza una lista que no pertenece al producto con 409', () => {
    const linea = lineaBase();
    linea.listaPrecio.idProducto = 2;

    expect(() => validarLineaCarrito(linea)).toThrow(ConflictException);
  });
});
