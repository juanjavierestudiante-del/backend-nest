import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { EstadoGenerico, Prisma, TipoPuntoEntrega } from '@prisma/client';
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
  configuracionEntrega: {
    findUnique: jest.Mock;
    upsert: jest.Mock;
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
    configuracionEntrega: {
      findUnique: jest.fn(),
      upsert: jest.fn(),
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
  describe('listarPublicos', () => {
    it('returns the page and meta.total from a single statement', async () => {
      const prisma = makePrisma();
      prisma.$queryRaw.mockResolvedValue([
        {
          id_punto_entrega: 7,
          nombre: 'Tienda',
          descripcion: null,
          referencia: null,
          estado: EstadoGenerico.Activo,
          orden: 0,
          tipo: TipoPuntoEntrega.RECOJO_TIENDA,
          fecha_creacion: new Date('2026-01-01T00:00:00.000Z'),
          fecha_actualizacion: new Date('2026-01-02T00:00:00.000Z'),
          total: 1,
        },
      ]);

      const resultado = await makeService(prisma).listarPublicos({ page: 1, limit: 20 });

      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(resultado.meta).toEqual({ page: 1, limit: 20, total: 1 });
      expect(resultado.data).toEqual([
        {
          idPuntoEntrega: 7,
          nombre: 'Tienda',
          descripcion: null,
          referencia: null,
          estado: EstadoGenerico.Activo,
          orden: 0,
          tipo: TipoPuntoEntrega.RECOJO_TIENDA,
          fechaCreacion: new Date('2026-01-01T00:00:00.000Z'),
          fechaActualizacion: new Date('2026-01-02T00:00:00.000Z'),
        },
      ]);
    });

    it('parameterizes the type filter instead of interpolating it', async () => {
      const prisma = makePrisma();
      prisma.$queryRaw.mockResolvedValue([]);

      await makeService(prisma).listarPublicos({ page: 2, limit: 5 }, TipoPuntoEntrega.PUNTO_ENTREGA);

      const sql = prisma.$queryRaw.mock.calls[0][0] as {
        strings: readonly string[];
        values: unknown[];
      };
      expect(sql.strings.join('')).not.toContain(TipoPuntoEntrega.PUNTO_ENTREGA);
      expect(sql.values).toEqual([
        EstadoGenerico.Activo,
        TipoPuntoEntrega.PUNTO_ENTREGA,
        TipoPuntoEntrega.PUNTO_ENTREGA,
        5,
        5,
      ]);
    });

    it('keeps meta.total when the page is empty', async () => {
      const prisma = makePrisma();
      prisma.$queryRaw.mockResolvedValue([
        {
          id_punto_entrega: null,
          nombre: null,
          descripcion: null,
          referencia: null,
          estado: null,
          orden: null,
          tipo: null,
          fecha_creacion: null,
          fecha_actualizacion: null,
          total: 0,
        },
      ]);

      const resultado = await makeService(prisma).listarPublicos({ page: 2, limit: 20 });

      expect(resultado.data).toEqual([]);
      expect(resultado.meta).toEqual({ page: 2, limit: 20, total: 0 });
    });
  });

  describe('obtenerConfiguracion', () => {
    it('reads the seeded row without writing', async () => {
      const prisma = makePrisma();
      prisma.configuracionEntrega.findUnique.mockResolvedValue({
        id: 1,
        deliveryHabilitado: false,
        montoMinimoDelivery: new Prisma.Decimal(450),
        mensajeDelivery: 'solo zona centro',
      });

      const resultado = await makeService(prisma).obtenerConfiguracion();

      expect(prisma.configuracionEntrega.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 1 } }),
      );
      expect(prisma.configuracionEntrega.upsert).not.toHaveBeenCalled();
      expect(resultado.data).toEqual({
        id: 1,
        deliveryHabilitado: false,
        montoMinimoDelivery: '450',
        mensajeDelivery: 'solo zona centro',
      });
    });

    it('falls back to the defaults without writing when the row is missing', async () => {
      const prisma = makePrisma();
      prisma.configuracionEntrega.findUnique.mockResolvedValue(null);

      const resultado = await makeService(prisma).obtenerConfiguracion();

      expect(prisma.configuracionEntrega.upsert).not.toHaveBeenCalled();
      expect(resultado.data).toEqual({
        id: 1,
        deliveryHabilitado: true,
        montoMinimoDelivery: '150',
        mensajeDelivery: null,
      });
    });
  });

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
