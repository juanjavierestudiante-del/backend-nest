import 'dotenv/config';
import { EstadoGenerico, PrismaClient, ProveedorAuth, RolUsuario } from '@prisma/client';
import { PrismaNeon } from '@prisma/adapter-neon';
import argon2 from 'argon2';

/** Valid Bolivian placeholder so the NOT NULL + unique phone rule is satisfied. */
const ADMIN_TELEFONO_PLACEHOLDER = '+59170000000';

async function main(): Promise<void> {
  const email = process.env.ADMIN_EMAIL?.trim();
  const password = process.env.ADMIN_PASSWORD;

  if (!email || !password) {
    console.log(
      '[seed] ADMIN_EMAIL y ADMIN_PASSWORD no están definidos: no se crea ningún admin.',
    );
    return;
  }

  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('[seed] DATABASE_URL no está definido');

  const prisma = new PrismaClient({
    adapter: new PrismaNeon({ connectionString: url, connectionTimeoutMillis: 15_000 }),
  });

  try {
    const passwordHash = await argon2.hash(password);

    // upsert with an empty update: an existing admin is never overwritten,
    // so re-running the seed cannot change its password.
    const admin = await prisma.usuario.upsert({
      where: { email },
      update: {},
      create: {
        nombre: 'Admin',
        email,
        telefono: ADMIN_TELEFONO_PLACEHOLDER,
        password: passwordHash,
        rol: RolUsuario.ADMIN,
        estado: EstadoGenerico.Activo,
        emailVerificado: true,
      },
    });

    await prisma.authAccount.upsert({
      where: {
        provider_providerUserId: {
          provider: ProveedorAuth.LOCAL,
          providerUserId: String(admin.id_usuario),
        },
      },
      update: {},
      create: {
        idUsuario: admin.id_usuario,
        provider: ProveedorAuth.LOCAL,
        providerUserId: String(admin.id_usuario),
      },
    });

    console.log(`[seed] Admin asegurado: ${email} (id_usuario=${admin.id_usuario})`);
  } finally {
    await prisma.$disconnect().catch(() => undefined);
  }
}

main().catch((error: unknown) => {
  console.error('[seed] Falló:', error);
  process.exitCode = 1;
});
