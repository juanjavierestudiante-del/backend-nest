import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { EstadoGenerico, Prisma } from '@prisma/client';
import { PaginacionDto } from '../../common/dto/paginacion.dto.js';
import { mapCatalogoError } from '../../common/utils/catalogo-error.util.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { ActualizarMarcaDto } from './dto/actualizar-marca.dto.js';
import { CrearMarcaDto } from './dto/crear-marca.dto.js';
import { MarcaDto, MarcasPaginadasDto } from './dto/marca.dto.js';

const MARCA_SELECT = {
  idMarca: true,
  nombre: true,
  estado: true,
} satisfies Prisma.MarcaSelect;

@Injectable()
export class MarcasService {
  constructor(private readonly prisma: PrismaService) {}

  async listar(paginacion: PaginacionDto, estado?: EstadoGenerico): Promise<MarcasPaginadasDto> {
    const where: Prisma.MarcaWhereInput = estado ? { estado } : {};
    const [total, filas] = await this.prisma.$transaction([
      this.prisma.marca.count({ where }),
      this.prisma.marca.findMany({
        where,
        orderBy: { nombre: 'asc' },
        skip: (paginacion.page - 1) * paginacion.limit,
        take: paginacion.limit,
        select: MARCA_SELECT,
      }),
    ]);

    return {
      data: filas,
      meta: { page: paginacion.page, limit: paginacion.limit, total },
    };
  }

  listarPublicas(paginacion: PaginacionDto): Promise<MarcasPaginadasDto> {
    return this.listar(paginacion, EstadoGenerico.Activo);
  }

  listarAdmin(paginacion: PaginacionDto): Promise<MarcasPaginadasDto> {
    return this.listar(paginacion);
  }

  async crear(dto: CrearMarcaDto): Promise<MarcaDto> {
    const nombre = dto.nombre.trim();
    await this.assertNombreDisponible(nombre);

    try {
      return await this.prisma.marca.create({
        data: { nombre },
        select: MARCA_SELECT,
      });
    } catch (error) {
      throw mapCatalogoError(error, 'Ya existe una marca con ese nombre.');
    }
  }

  async actualizar(idMarca: number, dto: ActualizarMarcaDto): Promise<MarcaDto> {
    if (dto.nombre === undefined) {
      throw new BadRequestException('Debe indicar el nombre de la marca.');
    }

    const nombre = dto.nombre.trim();
    await this.assertNombreDisponible(nombre, idMarca);

    try {
      return await this.prisma.marca.update({
        where: { idMarca },
        data: { nombre },
        select: MARCA_SELECT,
      });
    } catch (error) {
      throw mapCatalogoError(error, 'Ya existe una marca con ese nombre.');
    }
  }

  async cambiarEstado(idMarca: number, estado: EstadoGenerico): Promise<MarcaDto> {
    try {
      return await this.prisma.marca.update({
        where: { idMarca },
        data: { estado },
        select: MARCA_SELECT,
      });
    } catch (error) {
      throw mapCatalogoError(error);
    }
  }

  private async assertNombreDisponible(nombre: string, excluirId?: number): Promise<void> {
    const repetida = await this.prisma.marca.findFirst({
      where: {
        nombre: { equals: nombre, mode: 'insensitive' },
        ...(excluirId !== undefined ? { idMarca: { not: excluirId } } : {}),
      },
      select: { idMarca: true },
    });
    if (repetida) throw new ConflictException('Ya existe una marca con ese nombre.');
  }
}
