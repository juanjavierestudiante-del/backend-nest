import { BadRequestException } from '@nestjs/common';
import { RangoFechasDto } from './dto/rango-fechas.dto.js';

export interface RangoResuelto {
  desde: Date;
  hasta: Date;
}

const DIAS_POR_DEFECTO = 30;

const inicioDelDia = (fecha: Date): Date => {
  const copia = new Date(fecha);
  copia.setHours(0, 0, 0, 0);
  return copia;
};

const finDelDia = (fecha: Date): Date => {
  const copia = new Date(fecha);
  copia.setHours(23, 59, 59, 999);
  return copia;
};

export const claveDia = (fecha: Date): string => {
  const anio = fecha.getFullYear();
  const mes = String(fecha.getMonth() + 1).padStart(2, '0');
  const dia = String(fecha.getDate()).padStart(2, '0');
  return `${anio}-${mes}-${dia}`;
};

export const resolverRango = (query: RangoFechasDto): RangoResuelto => {
  if (query.desde !== undefined || query.hasta !== undefined) {
    const hasta = query.hasta ? finDelDia(new Date(query.hasta)) : finDelDia(new Date());
    const desde = query.desde
      ? inicioDelDia(new Date(query.desde))
      : inicioDelDia(new Date(hasta.getTime() - (DIAS_POR_DEFECTO - 1) * 86_400_000));

    if (Number.isNaN(desde.getTime()) || Number.isNaN(hasta.getTime())) {
      throw new BadRequestException('El rango de fechas no es válido');
    }
    if (desde.getTime() > hasta.getTime()) {
      throw new BadRequestException('La fecha inicial no puede ser posterior a la final');
    }
    return { desde, hasta };
  }

  const dias = query.dias ?? DIAS_POR_DEFECTO;
  if (dias < 1 || dias > 365) {
    throw new BadRequestException('dias debe estar entre 1 y 365');
  }

  const hasta = finDelDia(new Date());
  const desde = inicioDelDia(new Date(hasta.getTime() - (dias - 1) * 86_400_000));
  return { desde, hasta };
};
