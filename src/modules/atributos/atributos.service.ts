import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  EstadoGenerico,
  Prisma,
  TipoAtributo,
  TipoVisualizacionAtributo,
} from '@prisma/client';
import { ListarAdminQueryDto } from '../../common/dto/listar-admin.dto.js';
import { mapCatalogoError } from '../../common/utils/catalogo-error.util.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { ActualizarAtributoDto } from './dto/actualizar-atributo.dto.js';
import { ActualizarValorAtributoDto } from './dto/actualizar-valor-atributo.dto.js';
import {
  AtributoDto,
  AtributosPaginadosDto,
  ValorAtributoDto,
  ValoresAtributoPaginadosDto,
} from './dto/atributo.dto.js';
import { CrearAtributoDto } from './dto/crear-atributo.dto.js';
import { CrearValorAtributoDto } from './dto/crear-valor-atributo.dto.js';

const ATRIBUTO_SELECT = {
  idAtributo: true,
  nombre: true,
  tipo: true,
  unidad: true,
  tipoVisualizacion: true,
  estado: true,
} satisfies Prisma.AtributoSelect;

const VALOR_SELECT = {
  idValor: true,
  idAtributo: true,
  valor: true,
  visualValue: true,
  estado: true,
} satisfies Prisma.ValorAtributoSelect;

const COLOR_HEXADECIMAL = /^#(?:[\da-fA-F]{3}|[\da-fA-F]{6})$/;

function normalizarUnidad(unidad: string | null | undefined): string | null {
  if (unidad === null || unidad === undefined) return null;
  const limpia = unidad.trim();
  return limpia === '' ? null : limpia;
}

function tieneCampo(objeto: object, campo: string): boolean {
  return Object.prototype.hasOwnProperty.call(objeto, campo);
}

@Injectable()
export class AtributosService {
  constructor(private readonly prisma: PrismaService) {}

  async listar(paginacion: ListarAdminQueryDto): Promise<AtributosPaginadosDto> {
    const where: Prisma.AtributoWhereInput =
      paginacion.mostrarDesactivados === false ? { estado: EstadoGenerico.Activo } : {};
    const [total, filas] = await this.prisma.$transaction([
      this.prisma.atributo.count({ where }),
      this.prisma.atributo.findMany({
        where,
        orderBy: [{ nombre: 'asc' }, { idAtributo: 'asc' }],
        skip: (paginacion.page - 1) * paginacion.limit,
        take: paginacion.limit,
        select: ATRIBUTO_SELECT,
      }),
    ]);

    return {
      data: filas,
      meta: { page: paginacion.page, limit: paginacion.limit, total },
    };
  }

  async crear(dto: CrearAtributoDto): Promise<AtributoDto> {
    const nombre = dto.nombre.trim();
    const tipo = dto.tipo ?? TipoAtributo.TEXTO;
    const unidad = normalizarUnidad(dto.unidad);

    if (tipo !== TipoAtributo.NUMERO && unidad !== null) {
      throw new BadRequestException('La unidad solo se permite para atributos NUMERO.');
    }
    await this.assertNombreDisponible(nombre);

    try {
      return await this.prisma.atributo.create({
        data: {
          nombre,
          tipo,
          unidad,
          tipoVisualizacion: dto.tipoVisualizacion ?? TipoVisualizacionAtributo.text,
        },
        select: ATRIBUTO_SELECT,
      });
    } catch (error) {
      throw mapCatalogoError(error, 'Ya existe un atributo con ese nombre.');
    }
  }

  async actualizar(idAtributo: number, dto: ActualizarAtributoDto): Promise<AtributoDto> {
    if (Object.keys(dto).length === 0) {
      throw new BadRequestException('Debe indicar al menos un campo para actualizar.');
    }

    const actual = await this.prisma.atributo.findUnique({
      where: { idAtributo },
      select: { idAtributo: true, nombre: true, tipo: true, unidad: true },
    });
    if (!actual) throw new NotFoundException('Atributo no encontrado.');

    const tipo = dto.tipo ?? actual.tipo;
    const cambiaTipo = dto.tipo !== undefined && dto.tipo !== actual.tipo;
    const enviaUnidad = tieneCampo(dto, 'unidad');
    const unidadSolicitada = enviaUnidad ? normalizarUnidad(dto.unidad) : undefined;

    if (tipo !== TipoAtributo.NUMERO && unidadSolicitada !== undefined && unidadSolicitada !== null) {
      throw new BadRequestException('La unidad solo se permite para atributos NUMERO.');
    }

    if (cambiaTipo) {
      const valores = await this.prisma.valorAtributo.count({ where: { idAtributo } });
      if (valores > 0) {
        throw new ConflictException(
          'No se puede cambiar el tipo de un atributo que ya tiene valores.',
        );
      }
    }

    if (dto.tipoVisualizacion === TipoVisualizacionAtributo.color) {
      await this.assertVisualesHexadecimales(idAtributo);
    }

    if (dto.nombre !== undefined) await this.assertNombreDisponible(dto.nombre.trim(), idAtributo);

    const data: Prisma.AtributoUpdateInput = {};
    if (dto.nombre !== undefined) data.nombre = dto.nombre.trim();
    if (dto.tipo !== undefined) data.tipo = tipo;
    if (enviaUnidad) data.unidad = tipo === TipoAtributo.NUMERO ? unidadSolicitada : null;
    else if (cambiaTipo && tipo !== TipoAtributo.NUMERO) data.unidad = null;
    if (dto.tipoVisualizacion !== undefined) data.tipoVisualizacion = dto.tipoVisualizacion;

    try {
      return await this.prisma.atributo.update({
        where: { idAtributo },
        data,
        select: ATRIBUTO_SELECT,
      });
    } catch (error) {
      throw mapCatalogoError(error, 'Ya existe un atributo con ese nombre.');
    }
  }

  async cambiarEstado(idAtributo: number, estado: EstadoGenerico): Promise<AtributoDto> {
    try {
      return await this.prisma.atributo.update({
        where: { idAtributo },
        data: { estado },
        select: ATRIBUTO_SELECT,
      });
    } catch (error) {
      throw mapCatalogoError(error);
    }
  }

  async listarValores(
    idAtributo: number,
    paginacion: ListarAdminQueryDto,
  ): Promise<ValoresAtributoPaginadosDto> {
    await this.assertAtributoExiste(idAtributo);

    const where: Prisma.ValorAtributoWhereInput = {
      idAtributo,
      ...(paginacion.mostrarDesactivados === false ? { estado: EstadoGenerico.Activo } : {}),
    };
    const [total, filas] = await this.prisma.$transaction([
      this.prisma.valorAtributo.count({ where }),
      this.prisma.valorAtributo.findMany({
        where,
        orderBy: [{ valor: 'asc' }, { idValor: 'asc' }],
        skip: (paginacion.page - 1) * paginacion.limit,
        take: paginacion.limit,
        select: VALOR_SELECT,
      }),
    ]);

    return {
      data: filas,
      meta: { page: paginacion.page, limit: paginacion.limit, total },
    };
  }

  async crearValor(idAtributo: number, dto: CrearValorAtributoDto): Promise<ValorAtributoDto> {
    const atributo = await this.prisma.atributo.findUnique({
      where: { idAtributo },
      select: { idAtributo: true, tipoVisualizacion: true },
    });
    if (!atributo) throw new NotFoundException('Atributo no encontrado.');

    const valor = dto.valor.trim();
    const visualValue = dto.visualValue ?? null;
    this.assertVisualValue(atributo.tipoVisualizacion, visualValue);
    await this.assertValorDisponible(idAtributo, valor);

    try {
      return await this.prisma.valorAtributo.create({
        data: { idAtributo, valor, visualValue },
        select: VALOR_SELECT,
      });
    } catch (error) {
      throw mapCatalogoError(error, 'Ya existe un valor con ese nombre para este atributo.');
    }
  }

  async actualizarValor(
    idAtributo: number,
    idValor: number,
    dto: ActualizarValorAtributoDto,
  ): Promise<ValorAtributoDto> {
    if (Object.keys(dto).length === 0) {
      throw new BadRequestException('Debe indicar al menos un campo para actualizar.');
    }

    const atributo = await this.prisma.atributo.findUnique({
      where: { idAtributo },
      select: { idAtributo: true, tipoVisualizacion: true },
    });
    if (!atributo) throw new NotFoundException('Atributo no encontrado.');

    const valorActual = await this.prisma.valorAtributo.findUnique({
      where: { idValor },
      select: { idValor: true, idAtributo: true, valor: true, visualValue: true },
    });
    if (!valorActual || valorActual.idAtributo !== idAtributo) {
      throw new NotFoundException('Valor de atributo no encontrado.');
    }

    const valor = dto.valor !== undefined ? dto.valor.trim() : valorActual.valor;
    const visualValue = tieneCampo(dto, 'visualValue')
      ? (dto.visualValue ?? null)
      : valorActual.visualValue;
    this.assertVisualValue(atributo.tipoVisualizacion, visualValue);
    await this.assertValorDisponible(idAtributo, valor, idValor);

    const data: Prisma.ValorAtributoUpdateInput = {};
    if (dto.valor !== undefined) data.valor = valor;
    if (tieneCampo(dto, 'visualValue')) data.visualValue = visualValue;

    try {
      return await this.prisma.valorAtributo.update({
        where: { idValor },
        data,
        select: VALOR_SELECT,
      });
    } catch (error) {
      throw mapCatalogoError(error, 'Ya existe un valor con ese nombre para este atributo.');
    }
  }

  async cambiarEstadoValor(
    idAtributo: number,
    idValor: number,
    estado: EstadoGenerico,
  ): Promise<ValorAtributoDto> {
    await this.assertAtributoExiste(idAtributo);

    const valor = await this.prisma.valorAtributo.findUnique({
      where: { idValor },
      select: { idAtributo: true },
    });
    if (!valor || valor.idAtributo !== idAtributo) {
      throw new NotFoundException('Valor de atributo no encontrado.');
    }

    try {
      return await this.prisma.valorAtributo.update({
        where: { idValor },
        data: { estado },
        select: VALOR_SELECT,
      });
    } catch (error) {
      throw mapCatalogoError(error);
    }
  }

  private async assertAtributoExiste(idAtributo: number): Promise<void> {
    const atributo = await this.prisma.atributo.findUnique({
      where: { idAtributo },
      select: { idAtributo: true },
    });
    if (!atributo) throw new NotFoundException('Atributo no encontrado.');
  }

  private async assertNombreDisponible(nombre: string, excluirId?: number): Promise<void> {
    const repetido = await this.prisma.atributo.findFirst({
      where: {
        nombre: { equals: nombre, mode: 'insensitive' },
        ...(excluirId !== undefined ? { idAtributo: { not: excluirId } } : {}),
      },
      select: { idAtributo: true },
    });
    if (repetido) throw new ConflictException('Ya existe un atributo con ese nombre.');
  }

  private async assertValorDisponible(
    idAtributo: number,
    valor: string,
    excluirId?: number,
  ): Promise<void> {
    const repetido = await this.prisma.valorAtributo.findFirst({
      where: {
        idAtributo,
        valor: { equals: valor, mode: 'insensitive' },
        ...(excluirId !== undefined ? { idValor: { not: excluirId } } : {}),
      },
      select: { idValor: true },
    });
    if (repetido) {
      throw new ConflictException('Ya existe un valor con ese nombre para este atributo.');
    }
  }

  private async assertVisualesHexadecimales(idAtributo: number): Promise<void> {
    const valores = await this.prisma.valorAtributo.findMany({
      where: { idAtributo, visualValue: { not: null } },
      select: { visualValue: true },
    });
    if (valores.some((valor) => !COLOR_HEXADECIMAL.test(valor.visualValue ?? ''))) {
      throw new BadRequestException(
        'No se puede usar tipo color mientras existan valores visuales no hexadecimales.',
      );
    }
  }

  private assertVisualValue(
    tipoVisualizacion: TipoVisualizacionAtributo,
    visualValue: string | null,
  ): void {
    if (
      tipoVisualizacion === TipoVisualizacionAtributo.color &&
      visualValue !== null &&
      !COLOR_HEXADECIMAL.test(visualValue)
    ) {
      throw new BadRequestException(
        'visualValue debe tener formato hexadecimal #RGB o #RRGGBB para un atributo de color.',
      );
    }
  }
}
