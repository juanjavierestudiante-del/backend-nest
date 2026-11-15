import { Prisma } from '@prisma/client';

/**
 * Ensures the user's cart row exists and locks it for the rest of the
 * transaction. Every cart mutation (and order creation) must call this first:
 * the row lock is what serializes two concurrent writes to the same cart.
 *
 * `INSERT ... ON CONFLICT DO NOTHING` creates the row for users registered
 * before carts existed and for any path that did not create it. The following
 * `SELECT ... FOR UPDATE` waits for a concurrent creator to commit and then
 * returns the same row.
 */
export async function asegurarYBloquearCarrito(
  tx: Prisma.TransactionClient,
  idUsuario: number,
): Promise<number> {
  await tx.$executeRaw(Prisma.sql`
    INSERT INTO carrito (id_usuario)
    VALUES (${idUsuario})
    ON CONFLICT (id_usuario) DO NOTHING
  `);

  const filas = await tx.$queryRaw<{ id_carrito: number }[]>(Prisma.sql`
    SELECT id_carrito
      FROM carrito
     WHERE id_usuario = ${idUsuario}
     FOR UPDATE
  `);

  const fila = filas[0];
  if (!fila) {
    throw new Error('No se pudo crear ni bloquear el carrito del usuario.');
  }
  return fila.id_carrito;
}
