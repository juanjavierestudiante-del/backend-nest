import { Injectable, Logger } from '@nestjs/common';
import { EventoAcceso, Prisma } from '@prisma/client';
import { detectarNavegador } from '../../common/utils/user-agent.util.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { ListarAccesosDto } from './dto/listar-accesos.dto.js';
import { AccesosPaginadosDto } from './dto/registro-acceso.dto.js';

export interface RegistrarAccesoInput {
  idUsuario?: number | null;
  email?: string | null;
  evento: EventoAcceso;
  ip?: string | null;
  userAgent?: string | null;
}

const REGISTRO_SELECT = {
  idRegistro: true,
  idUsuario: true,
  email: true,
  evento: true,
  ip: true,
  navegador: true,
  fecha: true,
  usuario: {
    select: {
      id_usuario: true,
      nombre: true,
      apellido: true,
    },
  },
} satisfies Prisma.RegistroAccesoSelect;

@Injectable()
export class AccessLogService {
  private readonly logger = new Logger(AccessLogService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Access logging must never block authentication. A database hiccup is
   * reported and swallowed so the user can still log in or out.
   */
  async registrar(input: RegistrarAccesoInput): Promise<void> {
    try {
      await this.prisma.registroAcceso.create({
        data: {
          idUsuario: input.idUsuario ?? null,
          email: input.email ?? null,
          evento: input.evento,
          ip: input.ip ?? null,
          navegador: detectarNavegador(input.userAgent),
          userAgent: input.userAgent ?? null,
        },
      });
    } catch (error) {
      this.logger.warn(
        `No se pudo registrar el acceso ${input.evento}: ${(error as Error).message}`,
      );
    }
  }

  async listar(query: ListarAccesosDto): Promise<AccesosPaginadosDto> {
    const where: Prisma.RegistroAccesoWhereInput = {};

    if (query.idUsuario !== undefined) where.idUsuario = query.idUsuario;
    if (query.evento !== undefined) where.evento = query.evento;
    if (query.desde !== undefined || query.hasta !== undefined) {
      where.fecha = {};
      if (query.desde !== undefined) where.fecha.gte = new Date(query.desde);
      if (query.hasta !== undefined) where.fecha.lte = new Date(query.hasta);
    }

    const [total, filas] = await this.prisma.$transaction([
      this.prisma.registroAcceso.count({ where }),
      this.prisma.registroAcceso.findMany({
        where,
        select: REGISTRO_SELECT,
        orderBy: { fecha: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
    ]);

    return {
      data: filas,
      meta: { page: query.page, limit: query.limit, total },
    };
  }
}
