import type { PrismaService } from '../../prisma/prisma.service.js';
import { UsersService } from './users.service.js';

function setup() {
  const prisma = {
    $queryRaw: jest.fn(),
  };
  const service = new UsersService(prisma as unknown as PrismaService);
  return { service, prisma };
}

describe('UsersService.pingDatabase', () => {
  it('returns true when SELECT 1 succeeds', async () => {
    const { service, prisma } = setup();
    prisma.$queryRaw.mockResolvedValue([{ '?column?': 1 }]);

    await expect(service.pingDatabase()).resolves.toBe(true);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('returns false without leaking the database error', async () => {
    const { service, prisma } = setup();
    prisma.$queryRaw.mockRejectedValue(
      new Error('connection refused: postgresql://user:secret@host/db'),
    );

    await expect(service.pingDatabase()).resolves.toBe(false);
  });

  it('returns false when the probe times out', async () => {
    const { service, prisma } = setup();
    prisma.$queryRaw.mockReturnValue(new Promise(() => undefined));

    await expect(service.pingDatabase(10)).resolves.toBe(false);
  });
});
