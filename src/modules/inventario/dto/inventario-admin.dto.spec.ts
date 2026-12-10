import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { ActualizarStockAdminDto, AjustarStockAdminDto } from './inventario-admin.dto.js';

const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
});

function validarBody(value: unknown, metatype: new () => object) {
  return pipe.transform(value, { type: 'body', metatype });
}

describe('Inventario admin DTOs', () => {
  it('accepts a valid absolute update and preserves a null maximum', async () => {
    const resultado = await validarBody(
      { stockActual: 5, stockMinimo: 2, stockMaximo: null },
      ActualizarStockAdminDto,
    );

    expect(resultado).toMatchObject({
      stockActual: 5,
      stockMinimo: 2,
      stockMaximo: null,
    });
  });

  it('rejects additional fields', async () => {
    await expect(
      validarBody({ stockActual: 5, rol: 'ADMIN' }, ActualizarStockAdminDto),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects null or negative absolute stock', async () => {
    await expect(
      validarBody({ stockActual: null }, ActualizarStockAdminDto),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      validarBody({ stockActual: -1 }, ActualizarStockAdminDto),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a negative maximum', async () => {
    await expect(
      validarBody({ stockMaximo: -1 }, ActualizarStockAdminDto),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a zero or non-numeric relative adjustment', async () => {
    await expect(
      validarBody({ cantidad: 0 }, AjustarStockAdminDto),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      validarBody({ cantidad: '5' }, AjustarStockAdminDto),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('accepts a signed non-zero relative adjustment', async () => {
    const resultado = await validarBody({ cantidad: -3, motivo: 'Merma' }, AjustarStockAdminDto);

    expect(resultado).toMatchObject({ cantidad: -3, motivo: 'Merma' });
  });
});
