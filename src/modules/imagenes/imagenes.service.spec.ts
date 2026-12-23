import { NotFoundException } from '@nestjs/common';
import { EstadoGenerico } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { CloudinaryService } from './cloudinary.service.js';
import { ImagenesService } from './imagenes.service.js';

function makePrisma() {
  const tx = {
    imagenProducto: {
      delete: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
    },
    imagenVariante: {
      delete: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
    },
  };

  return {
    imagenProducto: {
      findUnique: jest.fn(),
    },
    imagenVariante: {
      findUnique: jest.fn(),
    },
    $transaction: jest.fn((cb: (client: typeof tx) => Promise<unknown>) => cb(tx)),
    tx,
  };
}

function makeService(prisma: ReturnType<typeof makePrisma>) {
  const cloudinary = { borrarImagen: jest.fn() };
  return {
    service: new ImagenesService(
      prisma as unknown as PrismaService,
      cloudinary as unknown as CloudinaryService,
    ),
    cloudinary,
  };
}

describe('ImagenesService', () => {
  describe('eliminarImagenProducto', () => {
    it('borra el asset y promueve la siguiente imagen cuando la eliminada era principal', async () => {
      const prisma = makePrisma();
      const { service, cloudinary } = makeService(prisma);
      prisma.imagenProducto.findUnique.mockResolvedValue({
        idImagen: 1,
        idProducto: 9,
        publicId: 'productos/uno',
        principal: true,
        estado: EstadoGenerico.Activo,
      });
      prisma.tx.imagenProducto.findFirst.mockResolvedValue({ idImagen: 2 });

      await service.eliminarImagenProducto(1);

      expect(cloudinary.borrarImagen).toHaveBeenCalledWith('productos/uno');
      expect(prisma.tx.imagenProducto.update).toHaveBeenCalledWith({
        where: { idImagen: 1 },
        data: { estado: EstadoGenerico.Inactivo, principal: false },
      });
      expect(prisma.tx.imagenProducto.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { idProducto: 9, estado: EstadoGenerico.Activo },
        }),
      );
      expect(prisma.tx.imagenProducto.update).toHaveBeenCalledWith({
        where: { idImagen: 2 },
        data: { principal: true },
      });
    });

    it('no toca otra imagen si la eliminada no era principal', async () => {
      const prisma = makePrisma();
      const { service } = makeService(prisma);
      prisma.imagenProducto.findUnique.mockResolvedValue({
        idImagen: 1,
        idProducto: 9,
        publicId: 'productos/uno',
        principal: false,
        estado: EstadoGenerico.Activo,
      });

      await service.eliminarImagenProducto(1);

      expect(prisma.tx.imagenProducto.update).toHaveBeenCalledWith({
        where: { idImagen: 1 },
        data: { estado: EstadoGenerico.Inactivo, principal: false },
      });
      expect(prisma.tx.imagenProducto.findFirst).not.toHaveBeenCalled();
    });

    it('lanza NotFoundException si la imagen no existe o ya está inactiva', async () => {
      const prisma = makePrisma();
      const { service, cloudinary } = makeService(prisma);
      prisma.imagenProducto.findUnique.mockResolvedValue(null);

      await expect(service.eliminarImagenProducto(99)).rejects.toThrow(NotFoundException);

      prisma.imagenProducto.findUnique.mockResolvedValue({
        idImagen: 1,
        idProducto: 9,
        publicId: 'productos/uno',
        principal: false,
        estado: EstadoGenerico.Inactivo,
      });
      await expect(service.eliminarImagenProducto(1)).rejects.toThrow(NotFoundException);
      expect(cloudinary.borrarImagen).not.toHaveBeenCalled();
    });
  });

  describe('eliminarImagenVariante', () => {
    it('promueve la siguiente imagen de la variante al eliminar la principal', async () => {
      const prisma = makePrisma();
      const { service, cloudinary } = makeService(prisma);
      prisma.imagenVariante.findUnique.mockResolvedValue({
        idImagen: 5,
        idVariante: 3,
        publicId: 'variantes/cinco',
        principal: true,
        estado: EstadoGenerico.Activo,
      });
      prisma.tx.imagenVariante.findFirst.mockResolvedValue({ idImagen: 6 });

      await service.eliminarImagenVariante(5);

      expect(cloudinary.borrarImagen).toHaveBeenCalledWith('variantes/cinco');
      expect(prisma.tx.imagenVariante.update).toHaveBeenCalledWith({
        where: { idImagen: 5 },
        data: { estado: EstadoGenerico.Inactivo, principal: false },
      });
      expect(prisma.tx.imagenVariante.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { idVariante: 3, estado: EstadoGenerico.Activo },
        }),
      );
      expect(prisma.tx.imagenVariante.update).toHaveBeenCalledWith({
        where: { idImagen: 6 },
        data: { principal: true },
      });
    });

    it('no promueve otra imagen si la eliminada no era principal', async () => {
      const prisma = makePrisma();
      const { service } = makeService(prisma);
      prisma.imagenVariante.findUnique.mockResolvedValue({
        idImagen: 5,
        idVariante: 3,
        publicId: 'variantes/cinco',
        principal: false,
        estado: EstadoGenerico.Activo,
      });

      await service.eliminarImagenVariante(5);

      expect(prisma.tx.imagenVariante.update).toHaveBeenCalledWith({
        where: { idImagen: 5 },
        data: { estado: EstadoGenerico.Inactivo, principal: false },
      });
      expect(prisma.tx.imagenVariante.findFirst).not.toHaveBeenCalled();
    });
  });
});
