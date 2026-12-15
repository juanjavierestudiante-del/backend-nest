import { semanticUnknownKey } from './proposal.utils.js';

describe('semanticUnknownKey', () => {
  it('consolida las variantes de la pregunta de surtido de colores', () => {
    const keys = [
      '¿Se vende surtido rojo+azul?',
      '¿Se vende surtido azul + rojo?',
      '¿Se vende surtido rojo y azul?',
      '¿Se comercializa como surtido rojo y azul?',
    ].map(semanticUnknownKey);
    expect(new Set(keys)).toEqual(new Set(['surtido:azul+rojo']));
  });

  it('consolida las variantes de material', () => {
    const keys = [
      'Material',
      'Material confirmado',
      '¿Cuál es el material?',
      '¿De qué material está fabricado?',
    ].map(semanticUnknownKey);
    expect(new Set(keys)).toEqual(new Set(['material']));
  });

  it('consolida tamaño y diámetro del producto pero no del empaque', () => {
    const product = ['Tamaño / diámetro.', 'Tamaño o diámetro.', '¿Cuál es el diámetro del producto?']
      .map(semanticUnknownKey);
    expect(new Set(product)).toEqual(new Set(['dimension_producto']));
    expect(semanticUnknownKey('Tamaño del empaque')).toBe('dimension_empaque');
    expect(semanticUnknownKey('Tamaño del paquete')).toBe('dimension_empaque');
  });

  it('no fusiona diámetro del producto con cantidad por paquete', () => {
    expect(semanticUnknownKey('¿Cuál es el diámetro del globo?')).not.toBe(
      semanticUnknownKey('¿Cuántos globos contiene el paquete?'),
    );
  });

  it('consolida unidades por paquete y mantiene separadas otras incógnitas', () => {
    expect(semanticUnknownKey('¿Cuántos globos contiene el paquete?')).toBe(
      semanticUnknownKey('Unidades reales por paquete'),
    );
    expect(semanticUnknownKey('Marca')).not.toBe(semanticUnknownKey('Certificaciones'));
  });
});
