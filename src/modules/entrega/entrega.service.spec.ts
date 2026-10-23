import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { EstadoGenerico, TipoPuntoEntrega } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { PuntoEntregaDto } from './dto/punto-entrega.dto.js';
import { EntregaService } from './entrega.service.js';

type PrismaMock = {
  $queryRaw: jest.Mock;
  $transaction: jest.Mock;
  puntoEntrega: {
    findUnique: jest.Mock;
    findFirst: jest.Mock;
    create: jest.Mock;
    update: jest.Mock;
  };
};

function makePrisma(): PrismaMock {
  const prisma = {
    $queryRaw: jest.fn(),
    $transaction: jest.fn(),
    puntoEntrega: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
  } as PrismaMock;

  // Interactive transactions receive the same mocked client as `tx`.
  prisma.$transaction.mockImplementation(async (callback: (tx: PrismaMock) => unknown) =>
    callback(prisma),
  );
  return prisma;
}

function makeService(prisma: PrismaMock): EntregaService {
  return new EntregaService(prisma as unknown as PrismaService);
}

function punto(overrides: Partial<PuntoEntregaDto> = {}): PuntoEntregaDto {
  return {
    idPuntoEntrega: 7,
    nombre: 'Tienda',
    descripcion: null,
    referencia: null,
    estado: EstadoGenerico.Activo,
    orden: 0,
    tipo: TipoPuntoEntrega.RECOJO_TIENDA,
    fechaCreacion: new Date(),
    fechaActualizacion: new Date(),
    ...overrides,
  };
}

/** Simulates the `SELECT ... FOR UPDATE` result for the active pickup rows. */
function recojosActivos(ids: number[]): Array<{ id_punto_entrega: number }> {
  return ids.map((id) => ({ id_punto_entrega: id }));
}

describe('EntregaService', () => {
  describe('crear', () => {
    it('rejects a case-insensitive duplicate name with 409', async () => {
      const prisma = makePrisma();
      prisma.$queryRaw.mockResolvedValue([{ bloqueado: 1 }]);
      prisma.puntoEntrega.findFirst.mockResolvedValue({ idPuntoEntrega: 1 });

      await expect(
        makeService(prisma).crear({ nombre: '  tienda  ', tipo: TipoPuntoEntrega.RECOJO_TIENDA }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.puntoEntrega.create).not.toHaveBeenCalled();
    });

    it('allows creating the first RECOJO_TIENDA with zero active rows', async () => {
      const prisma = makePrisma();
      prisma.$queryRaw.mockResolvedValue([{ bloqueado: 1 }]);
      prisma.puntoEntrega.findFirst.mockResolvedValue(null);
      prisma.puntoEntrega.create.mockResolvedValue(punto({ nombre: 'Tienda' }));

      const creado = await makeService(prisma).crear({
        nombre: '  Tienda  ',
        tipo: TipoPuntoEntrega.RECOJO_TIENDA,
      });

      expect(creado.idPuntoEntrega).toBe(7);
      expect(prisma.puntoEntrega.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            nombre: 'Tienda',
            estado: EstadoGenerico.Activo,
            orden: 0,
          }),
        }),
      );
    });
  });

  describe('actualizar', () => {
    it('rejects deactivating the last active RECOJO_TIENDA', async () => {
      const prisma = makePrisma();
      prisma.$queryRaw.mockResolvedValue(recojosActivos([7]));
      prisma.puntoEntrega.findUnique.mockResolvedValue(punto());

      await expect(
        makeService(prisma).actualizar(7, { estado: EstadoGenerico.Inactivo }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.puntoEntrega.update).not.toHaveBeenCalled();
    });

    it('rejects changing the type of the last active RECOJO_TIENDA', async () => {
      const prisma = makePrisma();
      prisma.$queryRaw.mockResolvedValue(recojosActivos([7]));
      prisma.puntoEntrega.findUnique.mockResolvedValue(punto());

      await expect(
        makeService(prisma).actualizar(7, { tipo: TipoPuntoEntrega.PUNTO_ENTREGA }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.puntoEntrega.update).not.toHaveBeenCalled();
    });

    it('deactivates when another active RECOJO_TIENDA remains', async () => {
      const prisma = makePrisma();
      prisma.$queryRaw.mockResolvedValue(recojosActivos([7, 8]));
      prisma.puntoEntrega.findUnique.mockResolvedValue(punto());
      prisma.puntoEntrega.update.mockResolvedValue(punto({ estado: EstadoGenerico.Inactivo }));

      const actualizado = await makeService(prisma).actualizar(7, {
        estado: EstadoGenerico.Inactivo,
      });

      expect(actualizado.estado).toBe(EstadoGenerico.Inactivo);
      expect(prisma.puntoEntrega.update).toHaveBeenCalledWith(
        expect.objectContaining({ where: { idPuntoEntrega: 7 } }),
      );
    });

    it('allows activating an inactive RECOJO_TIENDA when zero are active', async () => {
      const prisma = makePrisma();
      prisma.$queryRaw.mockResolvedValue(recojosActivos([]));
      prisma.puntoEntrega.findUnique.mockResolvedValue(punto({ estado: EstadoGenerico.Inactivo }));
      prisma.puntoEntrega.update.mockResolvedValue(punto({ estado: EstadoGenerico.Activo }));

      const actualizado = await makeService(prisma).actualizar(7, {
        estado: EstadoGenerico.Activo,
      });

      expect(actualizado.estado).toBe(EstadoGenerico.Activo);
      expect(prisma.puntoEntrega.update).toHaveBeenCalled();
    });

    it('rejects an empty payload', async () => {
      const prisma = makePrisma();

      await expect(makeService(prisma).actualizar(7, {})).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('returns 404 when the row does not exist', async () => {
      const prisma = makePrisma();
      prisma.$queryRaw
        .mockResolvedValueOnce([{ bloqueado: 1 }])
        .mockResolvedValueOnce(recojosActivos([]));
      prisma.puntoEntrega.findFirst.mockResolvedValue(null);
      prisma.puntoEntrega.findUnique.mockResolvedValue(null);

      await expect(
        makeService(prisma).actualizar(999, { nombre: 'Otro' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('cambiarEstado', () => {
    it('rejects deactivating the last active RECOJO_TIENDA', async () => {
      const prisma = makePrisma();
      prisma.$queryRaw.mockResolvedValue(recojosActivos([7]));
      prisma.puntoEntrega.findUnique.mockResolvedValue(punto());

      await expect(
        makeService(prisma).cambiarEstado(7, EstadoGenerico.Inactivo),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.puntoEntrega.update).not.toHaveBeenCalled();
    });

    it('deactivates when another active RECOJO_TIENDA remains', async () => {
      const prisma = makePrisma();
      prisma.$queryRaw.mockResolvedValue(recojosActivos([7, 8]));
      prisma.puntoEntrega.findUnique.mockResolvedValue(punto());
      prisma.puntoEntrega.update.mockResolvedValue(punto({ estado: EstadoGenerico.Inactivo }));

      const actualizado = await makeService(prisma).cambiarEstado(7, EstadoGenerico.Inactivo);

      expect(actualizado.estado).toBe(EstadoGenerico.Inactivo);
    });

    it('does not block deactivating a PUNTO_ENTREGA', async () => {
      const prisma = makePrisma();
      prisma.$queryRaw.mockResolvedValue(recojosActivos([8]));
      prisma.puntoEntrega.findUnique.mockResolvedValue(
        punto({ tipo: TipoPuntoEntrega.PUNTO_ENTREGA }),
      );
      prisma.puntoEntrega.update.mockResolvedValue(
        punto({ tipo: TipoPuntoEntrega.PUNTO_ENTREGA, estado: EstadoGenerico.Inactivo }),
      );

      const actualizado = await makeService(prisma).cambiarEstado(7, EstadoGenerico.Inactivo);

      expect(actualizado.estado).toBe(EstadoGenerico.Inactivo);
    });
  });
});
