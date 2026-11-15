import { Prisma } from '@prisma/client';
import { asegurarYBloquearCarrito } from './carrito-lock.util.js';

describe('asegurarYBloquearCarrito', () => {
  const tx = {
    $executeRaw: jest.fn(),
    $queryRaw: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('crea la fila si falta y devuelve el id bloqueado', async () => {
    tx.$executeRaw.mockResolvedValue(1);
    tx.$queryRaw.mockResolvedValue([{ id_carrito: 7 }]);

    const idCarrito = await asegurarYBloquearCarrito(
      tx as unknown as Prisma.TransactionClient,
      3,
    );

    expect(idCarrito).toBe(7);
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.$queryRaw.mock.invocationCallOrder[0],
    );
  });

  it('falla si la fila no se puede leer después del insert', async () => {
    tx.$executeRaw.mockResolvedValue(1);
    tx.$queryRaw.mockResolvedValue([]);

    await expect(
      asegurarYBloquearCarrito(tx as unknown as Prisma.TransactionClient, 3),
    ).rejects.toThrow(/No se pudo crear ni bloquear/);
  });
});
