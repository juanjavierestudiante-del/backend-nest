import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EstadoGenerico, Prisma, TipoPuntoEntrega } from '@prisma/client';
import { PaginacionDto } from '../../common/dto/paginacion.dto.js';
import { mapCatalogoError } from '../../common/utils/catalogo-error.util.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { ActualizarPuntoEntregaDto } from './dto/actualizar-punto-entrega.dto.js';
import {
  ConfiguracionEntregaDto,
  ConfiguracionEntregaRespuestaDto,
} from './dto/configuracion-entrega.dto.js';
import { ConfigurarEntregaDto } from './dto/configurar-entrega.dto.js';
import { CrearPuntoEntregaDto } from './dto/crear-punto-entrega.dto.js';
import { PuntoEntregaDto, PuntosEntregaPaginadosDto } from './dto/punto-entrega.dto.js';

const PUNTO_SELECT = {
  idPuntoEntrega: true,
  nombre: true,
  descripcion: true,
  referencia: true,
  estado: true,
  orden: true,
  tipo: true,
  fechaCreacion: true,
  fechaActualizacion: true,
} satisfies Prisma.PuntoEntregaSelect;

const CONFIG_SELECT = {
  id: true,
  deliveryHabilitado: true,
  montoMinimoDelivery: true,
  mensajeDelivery: true,
} satisfies Prisma.ConfiguracionEntregaSelect;

const MENSAJE_NOMBRE_DUPLICADO = 'Ya existe un punto de entrega con ese nombre.';
const MENSAJE_RECOJO_REQUERIDO = 'Siempre debe existir al menos un RECOJO_TIENDA activo.';

/**
 * Row of the public pickup-point listing. The `LEFT JOIN LATERAL` always
 * returns one row (the count), so the page columns are null only when the page
 * is empty.
 */
interface FilaPuntoPublico {
  id_punto_entrega: number | null;
  nombre: string | null;
  descripcion: string | null;
  referencia: string | null;
  estado: EstadoGenerico | null;
  orden: number | null;
  tipo: TipoPuntoEntrega | null;
  fecha_creacion: Date | null;
  fecha_actualizacion: Date | null;
  total: number;
}

function esPuntoDePagina(
  fila: FilaPuntoPublico,
): fila is FilaPuntoPublico & {
  id_punto_entrega: number;
  nombre: string;
  estado: EstadoGenerico;
  orden: number;
  tipo: TipoPuntoEntrega;
  fecha_creacion: Date;
  fecha_actualizacion: Date;
} {
  return (
    fila.id_punto_entrega !== null &&
    fila.nombre !== null &&
    fila.estado !== null &&
    fila.orden !== null &&
    fila.tipo !== null &&
    fila.fecha_creacion !== null &&
    fila.fecha_actualizacion !== null
  );
}

/** Returned when the configuration row was never seeded. Read-only fallback. */
const CONFIGURACION_POR_DEFECTO: ConfiguracionEntregaDto = {
  id: 1,
  deliveryHabilitado: true,
  montoMinimoDelivery: '150',
  mensajeDelivery: null,
};

function normalizarTexto(texto: string | null | undefined): string | null {
  if (texto === null || texto === undefined) return null;
  const limpio = texto.trim();
  return limpio === '' ? null : limpio;
}

function mapConfiguracion(dto: Prisma.ConfiguracionEntregaGetPayload<{ select: typeof CONFIG_SELECT }>): ConfiguracionEntregaDto {
  return {
    id: dto.id,
    deliveryHabilitado: dto.deliveryHabilitado,
    montoMinimoDelivery: dto.montoMinimoDelivery.toString(),
    mensajeDelivery: dto.mensajeDelivery,
  };
}

@Injectable()
export class EntregaService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Public pickup-point listing in a single statement: the page and
   * `meta.total` travel together, so no `BEGIN`/`COMMIT` and no second COUNT.
   * The empty page still returns `total`, because the count row survives the
   * LEFT JOIN LATERAL.
   */
  async listarPublicos(
    paginacion: PaginacionDto,
    tipo?: TipoPuntoEntrega,
  ): Promise<PuntosEntregaPaginadosDto> {
    const { page, limit } = paginacion;
    const filtroTipo = tipo ?? null;

    const filas = await this.prisma.$queryRaw<FilaPuntoPublico[]>(Prisma.sql`
      WITH filtrados AS (
        SELECT id_punto_entrega, nombre, descripcion, referencia, estado, orden, tipo,
               fecha_creacion, fecha_actualizacion
          FROM punto_entrega
         WHERE estado = ${EstadoGenerico.Activo}::"EstadoGenerico"
           AND (${filtroTipo}::"TipoPuntoEntrega" IS NULL
                OR tipo = ${filtroTipo}::"TipoPuntoEntrega")
      )
      SELECT f.id_punto_entrega, f.nombre, f.descripcion, f.referencia, f.estado,
             f.orden, f.tipo, f.fecha_creacion, f.fecha_actualizacion, t.total
        FROM (SELECT count(*)::int AS total FROM filtrados) t
        LEFT JOIN LATERAL (
          SELECT id_punto_entrega, nombre, descripcion, referencia, estado, orden, tipo,
                 fecha_creacion, fecha_actualizacion
            FROM filtrados
           ORDER BY orden ASC, nombre ASC, id_punto_entrega ASC
           LIMIT ${limit} OFFSET ${(page - 1) * limit}
        ) f ON true
    `);

    return {
      data: filas.filter(esPuntoDePagina).map((fila) => ({
        idPuntoEntrega: fila.id_punto_entrega,
        nombre: fila.nombre,
        descripcion: fila.descripcion,
        referencia: fila.referencia,
        estado: fila.estado,
        orden: fila.orden,
        tipo: fila.tipo,
        fechaCreacion: fila.fecha_creacion,
        fechaActualizacion: fila.fecha_actualizacion,
      })),
      meta: { page, limit, total: filas[0]?.total ?? 0 },
    };
  }

  async listarAdmin(
    paginacion: PaginacionDto,
    estado?: EstadoGenerico,
    tipo?: TipoPuntoEntrega,
  ): Promise<PuntosEntregaPaginadosDto> {
    const where: Prisma.PuntoEntregaWhereInput = {
      ...(estado ? { estado } : {}),
      ...(tipo ? { tipo } : {}),
    };

    return this.listarConFiltros(paginacion, where);
  }

  async obtener(idPuntoEntrega: number): Promise<PuntoEntregaDto> {
    const punto = await this.prisma.puntoEntrega.findUnique({
      where: { idPuntoEntrega },
      select: PUNTO_SELECT,
    });
    if (!punto) throw new NotFoundException('Punto de entrega no encontrado.');
    return punto;
  }

  async crear(dto: CrearPuntoEntregaDto): Promise<PuntoEntregaDto> {
    const nombre = dto.nombre.trim();

    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.bloquearNombreTx(tx, nombre);
        if (await this.nombreRepetidoTx(tx, nombre)) {
          throw new ConflictException(MENSAJE_NOMBRE_DUPLICADO);
        }

        return tx.puntoEntrega.create({
          data: {
            nombre,
            descripcion: normalizarTexto(dto.descripcion) ?? null,
            referencia: normalizarTexto(dto.referencia) ?? null,
            estado: dto.estado ?? EstadoGenerico.Activo,
            orden: dto.orden ?? 0,
            tipo: dto.tipo,
          },
          select: PUNTO_SELECT,
        });
      });
    } catch (error) {
      throw mapCatalogoError(error, MENSAJE_NOMBRE_DUPLICADO);
    }
  }

  async actualizar(idPuntoEntrega: number, dto: ActualizarPuntoEntregaDto): Promise<PuntoEntregaDto> {
    if (Object.keys(dto).length === 0) {
      throw new BadRequestException('Debe indicar al menos un campo para actualizar.');
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        if (dto.nombre !== undefined) {
          const nombre = dto.nombre.trim();
          await this.bloquearNombreTx(tx, nombre);
          if (await this.nombreRepetidoTx(tx, nombre, idPuntoEntrega)) {
            throw new ConflictException(MENSAJE_NOMBRE_DUPLICADO);
          }
        }

        const recojosActivos = await this.bloquearRecojosActivosTx(tx);
        const actual = await tx.puntoEntrega.findUnique({
          where: { idPuntoEntrega },
          select: PUNTO_SELECT,
        });
        if (!actual) throw new NotFoundException('Punto de entrega no encontrado.');

        const tipoFinal = dto.tipo ?? actual.tipo;
        const estadoFinal = dto.estado ?? actual.estado;
        this.validarRecojoActivoRestante(actual, tipoFinal, estadoFinal, recojosActivos);

        const data: Prisma.PuntoEntregaUpdateInput = {};
        if (dto.nombre !== undefined) data.nombre = dto.nombre.trim();
        if (dto.descripcion !== undefined) data.descripcion = normalizarTexto(dto.descripcion) ?? null;
        if (dto.referencia !== undefined) data.referencia = normalizarTexto(dto.referencia) ?? null;
        if (dto.orden !== undefined) data.orden = dto.orden;
        if (dto.tipo !== undefined) data.tipo = dto.tipo;
        if (dto.estado !== undefined) data.estado = dto.estado;

        return tx.puntoEntrega.update({
          where: { idPuntoEntrega },
          data,
          select: PUNTO_SELECT,
        });
      });
    } catch (error) {
      throw mapCatalogoError(error, MENSAJE_NOMBRE_DUPLICADO);
    }
  }

  async cambiarEstado(idPuntoEntrega: number, estado: EstadoGenerico): Promise<PuntoEntregaDto> {
    return this.prisma.$transaction(async (tx) => {
      const recojosActivos = await this.bloquearRecojosActivosTx(tx);
      const actual = await tx.puntoEntrega.findUnique({
        where: { idPuntoEntrega },
        select: PUNTO_SELECT,
      });
      if (!actual) throw new NotFoundException('Punto de entrega no encontrado.');

      this.validarRecojoActivoRestante(actual, actual.tipo, estado, recojosActivos);

      return tx.puntoEntrega.update({
        where: { idPuntoEntrega },
        data: { estado },
        select: PUNTO_SELECT,
      });
    });
  }

  async obtenerConfiguracion(): Promise<ConfiguracionEntregaRespuestaDto> {
    // Read-only: a GET must never write. The row is created by the admin PATCH
    // (or a seed); if it is missing, return the documented defaults.
    const config = await this.prisma.configuracionEntrega.findUnique({
      where: { id: 1 },
      select: CONFIG_SELECT,
    });
    return { data: config ? mapConfiguracion(config) : CONFIGURACION_POR_DEFECTO };
  }

  async actualizarConfiguracion(dto: ConfigurarEntregaDto): Promise<ConfiguracionEntregaRespuestaDto> {
    if (Object.keys(dto).length === 0) {
      throw new BadRequestException('Debe indicar al menos un campo para actualizar.');
    }

    const data: Prisma.ConfiguracionEntregaUpdateInput = {};
    if (dto.deliveryHabilitado !== undefined) data.deliveryHabilitado = dto.deliveryHabilitado;
    if (dto.montoMinimoDelivery !== undefined) data.montoMinimoDelivery = dto.montoMinimoDelivery;
    if (dto.mensajeDelivery !== undefined) data.mensajeDelivery = dto.mensajeDelivery ?? null;

    const config = await this.prisma.configuracionEntrega.upsert({
      where: { id: 1 },
      update: data,
      create: {
        deliveryHabilitado: dto.deliveryHabilitado ?? true,
        montoMinimoDelivery: dto.montoMinimoDelivery ?? 150,
        mensajeDelivery: dto.mensajeDelivery ?? null,
      },
      select: CONFIG_SELECT,
    });

    return { data: mapConfiguracion(config) };
  }

  private async listarConFiltros(
    paginacion: PaginacionDto,
    where: Prisma.PuntoEntregaWhereInput,
  ): Promise<PuntosEntregaPaginadosDto> {
    const [total, filas] = await this.prisma.$transaction([
      this.prisma.puntoEntrega.count({ where }),
      this.prisma.puntoEntrega.findMany({
        where,
        orderBy: [{ orden: 'asc' }, { nombre: 'asc' }, { idPuntoEntrega: 'asc' }],
        skip: (paginacion.page - 1) * paginacion.limit,
        take: paginacion.limit,
        select: PUNTO_SELECT,
      }),
    ]);

    return {
      data: filas,
      meta: { page: paginacion.page, limit: paginacion.limit, total },
    };
  }

  /**
   * Serializes create/rename operations that would collide under the
   * case-insensitive uniqueness rule, then checks for an existing match.
   * The advisory lock is released automatically when the transaction ends.
   */
  private async bloquearNombreTx(tx: Prisma.TransactionClient, nombre: string): Promise<void> {
    // Wrapped in a subquery: the driver adapter cannot deserialize `void`.
    await tx.$queryRaw(
      Prisma.sql`
        SELECT 1 AS "bloqueado"
        FROM (SELECT pg_advisory_xact_lock(hashtext(lower(${nombre})))) AS "lock"
      `,
    );
  }

  private async nombreRepetidoTx(
    tx: Prisma.TransactionClient,
    nombre: string,
    excluirId?: number,
  ): Promise<boolean> {
    const repetido = await tx.puntoEntrega.findFirst({
      where: {
        nombre: { equals: nombre, mode: 'insensitive' },
        ...(excluirId !== undefined ? { idPuntoEntrega: { not: excluirId } } : {}),
      },
      select: { idPuntoEntrega: true },
    });
    return repetido !== null;
  }

  /**
   * Locks every active pickup point in a stable id order so concurrent
   * deactivations cannot both observe "another one remains" and leave zero.
   */
  private async bloquearRecojosActivosTx(tx: Prisma.TransactionClient): Promise<number[]> {
    const filas = await tx.$queryRaw<Array<{ id_punto_entrega: number }>>(
      Prisma.sql`
        SELECT "id_punto_entrega"
        FROM "punto_entrega"
        WHERE "tipo" = ${TipoPuntoEntrega.RECOJO_TIENDA}::"TipoPuntoEntrega"
          AND "estado" = ${EstadoGenerico.Activo}::"EstadoGenerico"
        ORDER BY "id_punto_entrega" ASC
        FOR UPDATE
      `,
    );
    return filas.map((fila) => fila.id_punto_entrega);
  }

  /**
   * Only blocks updates that remove an active pickup point. Adding the first
   * active RECOJO_TIENDA (create or activate with zero active rows) is allowed.
   */
  private validarRecojoActivoRestante(
    actual: PuntoEntregaDto,
    tipoFinal: TipoPuntoEntrega,
    estadoFinal: EstadoGenerico,
    recojosActivos: number[],
  ): void {
    const eraRecojoActivo =
      actual.tipo === TipoPuntoEntrega.RECOJO_TIENDA && actual.estado === EstadoGenerico.Activo;
    const sigueRecojoActivo =
      tipoFinal === TipoPuntoEntrega.RECOJO_TIENDA && estadoFinal === EstadoGenerico.Activo;

    if (!eraRecojoActivo || sigueRecojoActivo) return;

    const otroActivo = recojosActivos.some((id) => id !== actual.idPuntoEntrega);
    if (!otroActivo) throw new ConflictException(MENSAJE_RECOJO_REQUERIDO);
  }
}
