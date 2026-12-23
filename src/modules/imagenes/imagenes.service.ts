import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EstadoGenerico } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import { CloudinaryService } from './cloudinary.service.js';
import {
  ImagenCategoriaDto,
  ImagenProductoDto,
  ImagenVarianteDto,
  ResultadoSubidaMultipleProductoDto,
  ResultadoSubidaMultipleVarianteDto,
} from './dto/imagenes.dto.js';

@Injectable()
export class ImagenesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cloudinary: CloudinaryService,
  ) {}

  // ─── PRODUCTO ──────────────────────────────────────────────

  async subirImagenProducto(
    idProducto: number,
    archivo: Express.Multer.File,
    principal = false,
    ordenImagen = 1,
  ): Promise<ImagenProductoDto> {
    if (!archivo) {
      throw new BadRequestException('No se envió ningún archivo');
    }

    const producto = await this.prisma.producto.findUnique({
      where: { idProducto },
      select: { idProducto: true },
    });
    if (!producto) {
      throw new NotFoundException('Producto no encontrado');
    }

    const { publicId, url } = await this.cloudinary.subirImagen(archivo.buffer, 'productos');

    const imagen = await this.prisma.imagenProducto.create({
      data: {
        idProducto,
        publicId,
        url,
        principal,
        ordenImagen,
      },
    });

    return imagen;
  }

  async subirMultiplesImagenesProducto(
    idProducto: number,
    archivos: Express.Multer.File[],
  ): Promise<ResultadoSubidaMultipleProductoDto> {
    if (!archivos || archivos.length === 0) {
      throw new BadRequestException('No se enviaron archivos');
    }

    const producto = await this.prisma.producto.findUnique({
      where: { idProducto },
      include: { imagenes: { where: { estado: EstadoGenerico.Activo } } },
    });
    if (!producto) {
      throw new NotFoundException('Producto no encontrado');
    }

    const imagenesExistentes = producto.imagenes.length;
    if (imagenesExistentes + archivos.length > 20) {
      throw new BadRequestException(
        `Máximo 20 imágenes por producto. Ya tienes ${imagenesExistentes} e intentas subir ${archivos.length}.`,
      );
    }

    const primeraEsPrincipal = imagenesExistentes === 0;
    const resultados: { imagen?: ImagenProductoDto; error?: string; archivo: string }[] = [];

    for (const archivo of archivos) {
      try {
        const { publicId, url } = await this.cloudinary.subirImagen(archivo.buffer, 'productos');

        const imagen = await this.prisma.imagenProducto.create({
          data: {
            idProducto,
            publicId,
            url,
            principal: primeraEsPrincipal && resultados.length === 0,
            ordenImagen: imagenesExistentes + resultados.length + 1,
          },
        });

        resultados.push({ imagen, archivo: archivo.originalname });
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Error al subir imagen';
        resultados.push({
          error: message,
          archivo: archivo.originalname,
        });
      }
    }

    const exitosas = resultados.filter((r) => r.imagen).map((r) => r.imagen!);
    const fallidas = resultados.filter((r) => r.error).map((r) => ({ archivo: r.archivo, error: r.error! }));

    return {
      imagenes: exitosas,
      fallidas,
      totalExitosas: exitosas.length,
      totalFallidas: fallidas.length,
    };
  }

  async eliminarImagenProducto(idImagen: number): Promise<void> {
    const imagen = await this.prisma.imagenProducto.findUnique({
      where: { idImagen },
    });
    if (!imagen || imagen.estado !== EstadoGenerico.Activo) {
      throw new NotFoundException('Imagen no encontrada');
    }

    await this.cloudinary.borrarImagen(imagen.publicId);
    await this.prisma.$transaction(async (tx) => {
      await tx.imagenProducto.update({
        where: { idImagen },
        data: { estado: EstadoGenerico.Inactivo, principal: false },
      });
      if (!imagen.principal) return;

      const siguiente = await tx.imagenProducto.findFirst({
        where: { idProducto: imagen.idProducto, estado: EstadoGenerico.Activo },
        orderBy: [{ ordenImagen: 'asc' }, { idImagen: 'asc' }],
        select: { idImagen: true },
      });
      if (siguiente) {
        await tx.imagenProducto.update({
          where: { idImagen: siguiente.idImagen },
          data: { principal: true },
        });
      }
    });
  }

  async marcarPrincipalProducto(idImagen: number): Promise<ImagenProductoDto> {
    const imagen = await this.prisma.imagenProducto.findUnique({
      where: { idImagen },
    });
    if (!imagen || imagen.estado !== EstadoGenerico.Activo) {
      throw new NotFoundException('Imagen no encontrada');
    }

    return this.prisma.$transaction(async (tx) => {
      await tx.imagenProducto.updateMany({
        where: { idProducto: imagen.idProducto, estado: EstadoGenerico.Activo },
        data: { principal: false },
      });

      return tx.imagenProducto.update({
        where: { idImagen },
        data: { principal: true },
      });
    });
  }

  // ─── VARIANTE ──────────────────────────────────────────────

  async subirImagenVariante(
    idVariante: number,
    archivo: Express.Multer.File,
    principal = false,
    ordenImagen = 1,
  ): Promise<ImagenVarianteDto> {
    if (!archivo) {
      throw new BadRequestException('No se envió ningún archivo');
    }

    const variante = await this.prisma.productoVariante.findUnique({
      where: { idVariante },
      select: { idVariante: true },
    });
    if (!variante) {
      throw new NotFoundException('Variante no encontrada');
    }

    const { publicId, url } = await this.cloudinary.subirImagen(archivo.buffer, 'variantes');

    const imagen = await this.prisma.imagenVariante.create({
      data: {
        idVariante,
        publicId,
        url,
        principal,
        ordenImagen,
      },
    });

    return imagen;
  }

  async subirMultiplesImagenesVariante(
    idVariante: number,
    archivos: Express.Multer.File[],
  ): Promise<ResultadoSubidaMultipleVarianteDto> {
    if (!archivos || archivos.length === 0) {
      throw new BadRequestException('No se enviaron archivos');
    }

    const variante = await this.prisma.productoVariante.findUnique({
      where: { idVariante },
      include: { imagenes: { where: { estado: EstadoGenerico.Activo } } },
    });
    if (!variante) {
      throw new NotFoundException('Variante no encontrada');
    }

    const imagenesExistentes = variante.imagenes.length;
    if (imagenesExistentes + archivos.length > 20) {
      throw new BadRequestException(
        `Máximo 20 imágenes por variante. Ya tienes ${imagenesExistentes} e intentas subir ${archivos.length}.`,
      );
    }

    const primeraEsPrincipal = imagenesExistentes === 0;
    const resultados: { imagen?: ImagenVarianteDto; error?: string; archivo: string }[] = [];

    for (const archivo of archivos) {
      try {
        const { publicId, url } = await this.cloudinary.subirImagen(archivo.buffer, 'variantes');

        const imagen = await this.prisma.imagenVariante.create({
          data: {
            idVariante,
            publicId,
            url,
            principal: primeraEsPrincipal && resultados.length === 0,
            ordenImagen: imagenesExistentes + resultados.length + 1,
          },
        });

        resultados.push({ imagen, archivo: archivo.originalname });
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Error al subir imagen';
        resultados.push({
          error: message,
          archivo: archivo.originalname,
        });
      }
    }

    const exitosas = resultados.filter((r) => r.imagen).map((r) => r.imagen!);
    const fallidas = resultados.filter((r) => r.error).map((r) => ({ archivo: r.archivo, error: r.error! }));

    return {
      imagenes: exitosas,
      fallidas,
      totalExitosas: exitosas.length,
      totalFallidas: fallidas.length,
    };
  }

  async eliminarImagenVariante(idImagen: number): Promise<void> {
    const imagen = await this.prisma.imagenVariante.findUnique({
      where: { idImagen },
    });
    if (!imagen || imagen.estado !== EstadoGenerico.Activo) {
      throw new NotFoundException('Imagen no encontrada');
    }

    await this.cloudinary.borrarImagen(imagen.publicId);
    await this.prisma.$transaction(async (tx) => {
      await tx.imagenVariante.update({
        where: { idImagen },
        data: { estado: EstadoGenerico.Inactivo, principal: false },
      });
      if (!imagen.principal) return;

      const siguiente = await tx.imagenVariante.findFirst({
        where: { idVariante: imagen.idVariante, estado: EstadoGenerico.Activo },
        orderBy: [{ ordenImagen: 'asc' }, { idImagen: 'asc' }],
        select: { idImagen: true },
      });
      if (siguiente) {
        await tx.imagenVariante.update({
          where: { idImagen: siguiente.idImagen },
          data: { principal: true },
        });
      }
    });
  }

  async marcarPrincipalVariante(idImagen: number): Promise<ImagenVarianteDto> {
    const imagen = await this.prisma.imagenVariante.findUnique({
      where: { idImagen },
    });
    if (!imagen || imagen.estado !== EstadoGenerico.Activo) {
      throw new NotFoundException('Imagen no encontrada');
    }

    return this.prisma.$transaction(async (tx) => {
      await tx.imagenVariante.updateMany({
        where: { idVariante: imagen.idVariante, estado: EstadoGenerico.Activo },
        data: { principal: false },
      });

      return tx.imagenVariante.update({
        where: { idImagen },
        data: { principal: true },
      });
    });
  }

  // ─── CATEGORÍA ─────────────────────────────────────────────

  async subirImagenCategoria(
    idCategoria: number,
    archivo: Express.Multer.File,
  ): Promise<ImagenCategoriaDto> {
    if (!archivo) {
      throw new BadRequestException('No se envió ningún archivo');
    }

    const categoria = await this.prisma.categoria.findUnique({
      where: { idCategoria },
      select: { idCategoria: true, imagenPublicId: true },
    });
    if (!categoria) {
      throw new NotFoundException('Categoría no encontrada');
    }

    if (categoria.imagenPublicId) {
      await this.cloudinary.borrarImagen(categoria.imagenPublicId);
    }

    const { publicId, url } = await this.cloudinary.subirImagen(archivo.buffer, 'categorias');

    const actualizada = await this.prisma.categoria.update({
      where: { idCategoria },
      data: { imagenPublicId: publicId, imagenUrl: url },
      select: { idCategoria: true, imagenUrl: true },
    });

    return actualizada;
  }

  async eliminarImagenCategoria(idCategoria: number): Promise<void> {
    const categoria = await this.prisma.categoria.findUnique({
      where: { idCategoria },
      select: { idCategoria: true, imagenPublicId: true },
    });
    if (!categoria) {
      throw new NotFoundException('Categoría no encontrada');
    }

    if (!categoria.imagenPublicId) {
      throw new BadRequestException('La categoría no tiene imagen');
    }

    await this.cloudinary.borrarImagen(categoria.imagenPublicId);
    await this.prisma.categoria.update({
      where: { idCategoria },
      data: { imagenPublicId: null, imagenUrl: null },
    });
  }
}
