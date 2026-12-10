import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { ActualizarPerfilDto } from './actualizar-perfil.dto.js';

const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
});

function validarBody(value: unknown) {
  return pipe.transform(value, { type: 'body', metatype: ActualizarPerfilDto });
}

describe('ActualizarPerfilDto', () => {
  it('trims names and normalizes a Bolivian phone number', async () => {
    const dto = (await validarBody({
      nombre: '  Ana María  ',
      apellido: '  Pérez  ',
      telefono: '700-123-45',
    })) as ActualizarPerfilDto;

    expect(dto).toMatchObject({
      nombre: 'Ana María',
      apellido: 'Pérez',
      telefono: '+59170012345',
    });
  });

  it('accepts a null or empty last name so the service can clear it', async () => {
    const conNull = (await validarBody({ apellido: null })) as ActualizarPerfilDto;
    const vacio = (await validarBody({ apellido: '   ' })) as ActualizarPerfilDto;

    expect(conNull.apellido).toBeNull();
    expect(vacio.apellido).toBe('');
  });

  it('rejects an empty or null name', async () => {
    await expect(validarBody({ nombre: '   ' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(validarBody({ nombre: null })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects an invalid phone number', async () => {
    await expect(validarBody({ telefono: '123' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(validarBody({ telefono: null })).rejects.toBeInstanceOf(BadRequestException);
    await expect(validarBody({ telefono: 70012345 })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('rejects additional fields', async () => {
    for (const field of ['email', 'password', 'rol', 'estado', 'id_usuario']) {
      await expect(
        validarBody({ nombre: 'Ana', [field]: 'no-permitido' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('accepts an empty object at DTO level; the service rejects it', async () => {
    const dto = (await validarBody({})) as ActualizarPerfilDto;

    expect(dto.nombre).toBeUndefined();
    expect(dto.apellido).toBeUndefined();
    expect(dto.telefono).toBeUndefined();
  });
});
