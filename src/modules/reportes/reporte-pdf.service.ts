import { Injectable } from '@nestjs/common';
import { EstadoPedido } from '@prisma/client';
import PDFDocument from 'pdfkit';
import { PrismaService } from '../../prisma/prisma.service.js';
import { RangoFechasDto } from './dto/rango-fechas.dto.js';
import { resolverRango } from './rango-fechas.util.js';

const COLOR_PRIMARIO = '#5b1fb8';
const COLOR_TEXTO = '#1a0b2e';
const COLOR_MUTED = '#6b5fa0';
const COLOR_LINEA = '#ded7ef';

const formatearFecha = (fecha: Date): string =>
  new Intl.DateTimeFormat('es-BO', {
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(fecha);

const formatearBs = (valor: number): string => `Bs. ${valor.toFixed(2)}`;

@Injectable()
export class ReportePdfService {
  constructor(private readonly prisma: PrismaService) {}

  async generarPedidos(query: RangoFechasDto): Promise<Buffer> {
    const { desde, hasta } = resolverRango(query);
    const pedidos = await this.prisma.pedido.findMany({
      where: { fechaCreacion: { gte: desde, lte: hasta } },
      select: {
        idPedido: true,
        fechaCreacion: true,
        nombreContacto: true,
        estado: true,
        total: true,
      },
      orderBy: { fechaCreacion: 'asc' },
      take: 1_000,
    });

    const cancelados = pedidos.filter((pedido) => pedido.estado === EstadoPedido.CANCELADO);
    const validos = pedidos.filter((pedido) => pedido.estado !== EstadoPedido.CANCELADO);
    const ventas = validos.reduce((total, pedido) => total + Number(pedido.total), 0);

    return new Promise<Buffer>((resolve, reject) => {
      const doc = new PDFDocument({ size: 'A4', margin: 40, bufferPages: true });
      const chunks: Buffer[] = [];

      doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      doc.fillColor(COLOR_PRIMARIO).font('Helvetica-Bold').fontSize(20);
      doc.text('Trinity Party');
      doc.fillColor(COLOR_TEXTO).font('Helvetica-Bold').fontSize(14);
      doc.text('Reporte de pedidos');
      doc.moveDown(0.4);
      doc.font('Helvetica').fontSize(9).fillColor(COLOR_MUTED);
      doc.text(`Desde: ${formatearFecha(desde)}  ·  Hasta: ${formatearFecha(hasta)}`);
      doc.text(`Generado: ${formatearFecha(new Date())}`);
      doc.moveDown(1);

      doc.fillColor(COLOR_TEXTO).font('Helvetica-Bold').fontSize(11);
      doc.text('Resumen');
      doc.font('Helvetica').fontSize(9).fillColor(COLOR_TEXTO);
      doc.text(`Pedidos: ${pedidos.length}`);
      doc.text(`Pedidos válidos: ${validos.length}`);
      doc.text(`Pedidos cancelados: ${cancelados.length}`);
      doc.text(`Ventas (sin cancelados): ${formatearBs(ventas)}`);
      doc.moveDown(1);

      const dibujarCabecera = () => {
        const y = doc.y;
        doc.fillColor(COLOR_PRIMARIO).font('Helvetica-Bold').fontSize(8);
        doc.text('ID', 40, y, { width: 40 });
        doc.text('Fecha', 80, y, { width: 90 });
        doc.text('Cliente', 170, y, { width: 175 });
        doc.text('Estado', 345, y, { width: 80 });
        doc.text('Total', 425, y, { width: 90, align: 'right' });
        doc.moveTo(40, y + 12).lineTo(555, y + 12).strokeColor(COLOR_LINEA).stroke();
        doc.y = y + 18;
      };

      dibujarCabecera();

      for (const pedido of pedidos) {
        if (doc.y > 750) {
          doc.addPage();
          dibujarCabecera();
        }

        const y = doc.y;
        doc.font('Helvetica').fontSize(8).fillColor(COLOR_TEXTO);
        doc.text(String(pedido.idPedido), 40, y, { width: 40 });
        doc.text(formatearFecha(pedido.fechaCreacion), 80, y, { width: 90, ellipsis: true });
        doc.text(pedido.nombreContacto, 170, y, { width: 175, ellipsis: true });
        doc.text(pedido.estado, 345, y, { width: 80 });
        doc.text(formatearBs(Number(pedido.total)), 425, y, { width: 90, align: 'right' });
        doc.y = y + 16;
        doc.moveTo(40, doc.y - 4).lineTo(555, doc.y - 4).strokeColor('#f0ecf9').stroke();
      }

      if (pedidos.length === 0) {
        doc.moveDown(1);
        doc.font('Helvetica').fontSize(9).fillColor(COLOR_MUTED);
        doc.text('No hay pedidos en el rango solicitado.');
      }

      if (pedidos.length >= 1_000) {
        doc.moveDown(1);
        doc.font('Helvetica').fontSize(8).fillColor(COLOR_MUTED);
        doc.text('El reporte muestra los primeros 1000 pedidos del rango.');
      }

      const range = doc.bufferedPageRange();
      for (let i = range.start; i < range.start + range.count; i += 1) {
        doc.switchToPage(i);
        doc.font('Helvetica').fontSize(8).fillColor(COLOR_MUTED);
        doc.text(
          `Página ${i + 1} de ${range.count}`,
          40,
          800,
          { width: 515, align: 'right' },
        );
      }

      doc.end();
    });
  }
}
