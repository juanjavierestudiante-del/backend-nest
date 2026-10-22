import { type INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { RolUsuario, TipoAtributo, TipoVisualizacionAtributo } from '@prisma/client';
import request from 'supertest';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

/**
 * HTTP e2e for the attribute module. Boots the real AppModule so guards,
 * ValidationPipe and Prisma run as in production.
 *
 *   TEST_DATABASE_URL="postgresql://…@…-pooler.…/neondb?sslmode=require" \
 *     pnpm test:e2e -- atributos
 *
 * Run it against a throwaway Neon branch. Without TEST_DATABASE_URL the suite
 * is skipped.
 */
const TEST_URL = process.env.TEST_DATABASE_URL;
const describeDb = TEST_URL ? describe : describe.skip;

const noopThrottlerStorage = {
  increment: () =>
    Promise.resolve({ totalHits: 0, timeToExpire: 0, isBlocked: false, timeToBlockExpire: 0 }),
};

async function medir<T>(label: string, fn: () => Promise<T>): Promise<T> {
  const inicio = performance.now();
  const resultado = await fn();
  if (process.env.PERF_LOG === 'true') {
    console.info(`[perf] ${label}: ${(performance.now() - inicio).toFixed(1)}ms`);
  }
  return resultado;
}

describeDb('Atributos HTTP (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let prisma: PrismaService;
  let jwt: JwtService;

  const sufijo = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const JWT_SECRET = `e2e-atributo-${sufijo}`;

  let tokenAdmin = '';
  let tokenEmpleado = '';
  let tokenCliente = '';

  let materialId = 0;
  let materialNombre = '';
  let numeroId = 0;
  let colorId = 0;
  let valorMaterialId = 0;
  let valorColorId = 0;

  const authAdmin = () => ({ Authorization: `Bearer ${tokenAdmin}` });
  const authEmpleado = () => ({ Authorization: `Bearer ${tokenEmpleado}` });
  const authCliente = () => ({ Authorization: `Bearer ${tokenCliente}` });

  async function crearUsuario(nombre: string, rol: RolUsuario) {
    return prisma.usuario.create({
      data: {
        nombre: `${nombre} ${sufijo}`,
        apellido: 'Apellido',
        email: `${nombre.toLowerCase()}-${sufijo}@example.com`,
        rol,
      },
      select: { id_usuario: true, email: true, rol: true },
    });
  }

  function crearAtributo(cuerpo: Record<string, unknown>, token = tokenAdmin): request.Test {
    return http.post('/admin/atributos').set('Authorization', `Bearer ${token}`).send(cuerpo);
  }

  function crearValor(
    idAtributo: number,
    cuerpo: Record<string, unknown>,
    token = tokenAdmin,
  ): request.Test {
    return http
      .post(`/admin/atributos/${idAtributo}/valores`)
      .set('Authorization', `Bearer ${token}`)
      .send(cuerpo);
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_URL as string;
    process.env.DIRECT_URL = TEST_URL as string;
    process.env.NODE_ENV = 'test';
    process.env.FRONTEND_URL = process.env.FRONTEND_URL ?? 'http://localhost:5173';
    process.env.JWT_SECRET = JWT_SECRET;

    const { AppModule } = await import('../src/app.module.js');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ThrottlerStorage)
      .useValue(noopThrottlerStorage)
      .compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    http = request(app.getHttpServer());
    prisma = app.get(PrismaService);
    jwt = new JwtService({ secret: JWT_SECRET });

    const admin = await crearUsuario('Admin', RolUsuario.ADMIN);
    const empleado = await crearUsuario('Empleado', RolUsuario.EMPLEADO);
    const cliente = await crearUsuario('Cliente', RolUsuario.CLIENTE);

    tokenAdmin = jwt.sign({ sub: admin.id_usuario, email: admin.email, role: admin.rol });
    tokenEmpleado = jwt.sign({
      sub: empleado.id_usuario,
      email: empleado.email,
      role: empleado.rol,
    });
    tokenCliente = jwt.sign({ sub: cliente.id_usuario, email: cliente.email, role: cliente.rol });
  });

  afterAll(async () => {
    await app?.close();
  });

  it('exige token en todas las rutas de atributos (401)', async () => {
    await http.get('/admin/atributos').expect(401);
    await http.get('/admin/atributos/1/valores').expect(401);
    await http.post('/admin/atributos').send({ nombre: 'X' }).expect(401);
    await http.patch('/admin/atributos/1').send({ nombre: 'X' }).expect(401);
    await http.patch('/admin/atributos/1/estado').send({ estado: 'Activo' }).expect(401);
    await http.post('/admin/atributos/1/valores').send({ valor: 'X' }).expect(401);
    await http
      .patch('/admin/atributos/1/valores/1')
      .send({ valor: 'X' })
      .expect(401);
    await http
      .patch('/admin/atributos/1/valores/1/estado')
      .send({ estado: 'Activo' })
      .expect(401);
  });

  it('crea un atributo con defaults, recorta el nombre y no expone campos internos', async () => {
    materialNombre = `Material ${sufijo}`;
    const res = await crearAtributo({ nombre: `  ${materialNombre}  ` }).expect(201);

    materialId = res.body.data.idAtributo;
    expect(res.body.data).toEqual({
      idAtributo: materialId,
      nombre: materialNombre,
      tipo: TipoAtributo.TEXTO,
      unidad: null,
      tipoVisualizacion: TipoVisualizacionAtributo.text,
      estado: 'Activo',
    });
  });

  it('valida tipo, unidad, visualización, estado y cuerpos vacíos (400)', async () => {
    await crearAtributo({ nombre: '   ' }).expect(400);
    await crearAtributo({ nombre: `Tipo ${sufijo}`, tipo: 'FECHA' }).expect(400);
    await crearAtributo({
      nombre: `Visual ${sufijo}`,
      tipoVisualizacion: 'hexadecimal',
    }).expect(400);
    await crearAtributo({ nombre: `Estado ${sufijo}`, estado: 'Inactivo' }).expect(400);
    await crearAtributo({
      nombre: `Unidad ${sufijo}`,
      tipo: TipoAtributo.TEXTO,
      unidad: 'cm',
    }).expect(400);

    await http.patch(`/admin/atributos/${materialId}`).set(authAdmin()).send({}).expect(400);
    await http
      .patch(`/admin/atributos/${materialId}`)
      .set(authAdmin())
      .send({ unidad: 'cm' })
      .expect(400);
    await http
      .patch(`/admin/atributos/${materialId}/estado`)
      .set(authAdmin())
      .send({ estado: 'Borrado' })
      .expect(400);
    await http.get('/admin/atributos/abc/valores').set(authAdmin()).expect(400);
  });

  it('crea un atributo NUMERO con unidad y uno de color', async () => {
    const numero = await crearAtributo({
      nombre: `Peso ${sufijo}`,
      tipo: TipoAtributo.NUMERO,
      unidad: ' kg ',
    }).expect(201);
    numeroId = numero.body.data.idAtributo;
    expect(numero.body.data).toEqual(
      expect.objectContaining({ tipo: 'NUMERO', unidad: 'kg' }),
    );

    const color = await crearAtributo({
      nombre: `Color ${sufijo}`,
      tipoVisualizacion: TipoVisualizacionAtributo.color,
    }).expect(201);
    colorId = color.body.data.idAtributo;
    expect(color.body.data.tipoVisualizacion).toBe('color');
  });

  it('aplica RBAC: EMPLEADO lee, pero no escribe; CLIENTE no entra', async () => {
    await http.get('/admin/atributos').set(authEmpleado()).expect(200);
    await http.get(`/admin/atributos/${materialId}/valores`).set(authEmpleado()).expect(200);
    await http.get('/admin/atributos').set(authCliente()).expect(403);

    await crearAtributo({ nombre: `No permitida ${sufijo}` }, tokenEmpleado).expect(403);
    await http
      .patch(`/admin/atributos/${materialId}`)
      .set(authEmpleado())
      .send({ nombre: `Otro ${sufijo}` })
      .expect(403);
    await http
      .patch(`/admin/atributos/${materialId}/estado`)
      .set(authEmpleado())
      .send({ estado: 'Inactivo' })
      .expect(403);
    await crearValor(materialId, { valor: `No permitido ${sufijo}` }, tokenEmpleado).expect(403);
    await http
      .patch(`/admin/atributos/${materialId}/valores/1`)
      .set(authEmpleado())
      .send({ valor: 'X' })
      .expect(403);
  });

  it('rechaza nombres duplicados, incluso con distinto casing (409)', async () => {
    await crearAtributo({ nombre: materialNombre }).expect(409);
    await crearAtributo({ nombre: materialNombre.toLowerCase() }).expect(409);
  });

  it('resuelve una carrera de creación idéntica con un 201 y un 409', async () => {
    const nombre = `Carrera ${sufijo}`;
    const [primera, segunda] = await Promise.all([
      crearAtributo({ nombre }),
      crearAtributo({ nombre }),
    ]);

    expect([primera.status, segunda.status].sort()).toEqual([201, 409]);
  });

  it('lista con { data, meta } y pagina atributos y valores', async () => {
    const lista = await medir('GET /admin/atributos', () =>
      http.get('/admin/atributos?page=1&limit=2').set(authAdmin()).expect(200),
    );
    expect(lista.body.data.length).toBeGreaterThan(0);
    expect(lista.body.data.length).toBeLessThanOrEqual(2);
    expect(lista.body.meta).toEqual({ page: 1, limit: 2, total: expect.any(Number) });
    expect(lista.body.data[0]).not.toHaveProperty('valores');

    const vacios = await http
      .get(`/admin/atributos/${materialId}/valores`)
      .set(authAdmin())
      .expect(200);
    expect(vacios.body).toEqual({ data: [], meta: { page: 1, limit: 20, total: 0 } });

    await http.get('/admin/atributos/999999999/valores').set(authAdmin()).expect(404);
  });

  it('actualiza el nombre y limpia la unidad al cambiar NUMERO a TEXTO', async () => {
    materialNombre = `Material renombrado ${sufijo}`;
    const renombrado = await http
      .patch(`/admin/atributos/${materialId}`)
      .set(authAdmin())
      .send({ nombre: `  ${materialNombre}  ` })
      .expect(200);
    expect(renombrado.body.data.nombre).toBe(materialNombre);

    const numero = await http
      .patch(`/admin/atributos/${numeroId}`)
      .set(authAdmin())
      .send({ tipo: TipoAtributo.TEXTO })
      .expect(200);
    expect(numero.body.data).toEqual(
      expect.objectContaining({ tipo: 'TEXTO', unidad: null }),
    );
  });

  it('gestiona valores, rechaza duplicados y respeta la pertenencia al atributo', async () => {
    const rojo = await crearValor(materialId, { valor: '  Rojo  ' }).expect(201);
    valorMaterialId = rojo.body.data.idValor;
    expect(rojo.body.data).toEqual({
      idValor: valorMaterialId,
      idAtributo: materialId,
      valor: 'Rojo',
      visualValue: null,
      estado: 'Activo',
    });

    await crearValor(materialId, { valor: 'Rojo' }).expect(409);
    await crearValor(materialId, { valor: 'rojo' }).expect(409);

    const [primera, segunda] = await Promise.all([
      crearValor(materialId, { valor: 'Azul' }),
      crearValor(materialId, { valor: 'Azul' }),
    ]);
    expect([primera.status, segunda.status].sort()).toEqual([201, 409]);

    const lista = await medir('GET /admin/atributos/:id/valores', () =>
      http
        .get(`/admin/atributos/${materialId}/valores?page=1&limit=1`)
        .set(authAdmin())
        .expect(200),
    );
    expect(lista.body.data).toHaveLength(1);
    expect(lista.body.meta).toEqual({ page: 1, limit: 1, total: expect.any(Number) });
    expect(lista.body.meta.total).toBeGreaterThanOrEqual(2);

    const ajeno = await crearValor(colorId, { valor: 'Ajeno' }).expect(201);
    await http
      .patch(`/admin/atributos/${materialId}/valores/${ajeno.body.data.idValor}`)
      .set(authAdmin())
      .send({ valor: 'No pertenece' })
      .expect(404);
    await http
      .patch(`/admin/atributos/${materialId}/valores/${ajeno.body.data.idValor}/estado`)
      .set(authAdmin())
      .send({ estado: 'Inactivo' })
      .expect(404);

    await http
      .patch(`/admin/atributos/${materialId}/valores/${valorMaterialId}`)
      .set(authAdmin())
      .send({ valor: 'azul' })
      .expect(409);
    await http
      .patch(`/admin/atributos/${materialId}/valores/${valorMaterialId}`)
      .set(authAdmin())
      .send({})
      .expect(400);
    await http
      .patch(`/admin/atributos/${materialId}/valores/${valorMaterialId}`)
      .set(authAdmin())
      .send({ valor: 'Carmesí' })
      .expect(200);
  });

  it('exige hexadecimal válido cuando el atributo usa color', async () => {
    await crearValor(colorId, { valor: 'Malo', visualValue: 'red' }).expect(400);

    const verde = await crearValor(colorId, {
      valor: 'Verde',
      visualValue: '#0f0',
    }).expect(201);
    valorColorId = verde.body.data.idValor;
    expect(verde.body.data.visualValue).toBe('#0f0');

    await http
      .patch(`/admin/atributos/${colorId}/valores/${valorColorId}`)
      .set(authAdmin())
      .send({ valor: 'Verde', visualValue: '#00FF00' })
      .expect(200);
    await http
      .patch(`/admin/atributos/${colorId}/valores/${valorColorId}`)
      .set(authAdmin())
      .send({ visualValue: 'verde' })
      .expect(400);
    await http
      .patch(`/admin/atributos/${colorId}/valores/${valorColorId}`)
      .set(authAdmin())
      .send({ visualValue: null })
      .expect(200);
  });

  it('no cambia el tipo si ya tiene valores y valida los visuales al pasar a color (409/400)', async () => {
    await http
      .patch(`/admin/atributos/${materialId}`)
      .set(authAdmin())
      .send({ tipo: TipoAtributo.NUMERO, unidad: 'cm' })
      .expect(409);

    const invalido = await crearValor(materialId, {
      valor: 'Visual inválido',
      visualValue: 'rojo',
    }).expect(201);

    await http
      .patch(`/admin/atributos/${materialId}`)
      .set(authAdmin())
      .send({ tipoVisualizacion: TipoVisualizacionAtributo.color })
      .expect(400);

    await http
      .patch(`/admin/atributos/${materialId}/valores/${invalido.body.data.idValor}`)
      .set(authAdmin())
      .send({ visualValue: '#ABC' })
      .expect(200);

    await http
      .patch(`/admin/atributos/${materialId}`)
      .set(authAdmin())
      .send({ tipoVisualizacion: TipoVisualizacionAtributo.color })
      .expect(200);
  });

  it('cambia estados de atributo y valor, y devuelve 404 cuando no existen', async () => {
    const inactivo = await http
      .patch(`/admin/atributos/${numeroId}/estado`)
      .set(authAdmin())
      .send({ estado: 'Inactivo' })
      .expect(200);
    expect(inactivo.body.data.estado).toBe('Inactivo');

    await http
      .patch(`/admin/atributos/${numeroId}/estado`)
      .set(authAdmin())
      .send({ estado: 'Activo' })
      .expect(200);

    const valorInactivo = await http
      .patch(`/admin/atributos/${colorId}/valores/${valorColorId}/estado`)
      .set(authAdmin())
      .send({ estado: 'Inactivo' })
      .expect(200);
    expect(valorInactivo.body.data.estado).toBe('Inactivo');

    await http
      .patch('/admin/atributos/999999999')
      .set(authAdmin())
      .send({ nombre: 'No existe' })
      .expect(404);
    await http
      .patch('/admin/atributos/999999999/estado')
      .set(authAdmin())
      .send({ estado: 'Activo' })
      .expect(404);
    await http
      .patch(`/admin/atributos/${materialId}/valores/999999999`)
      .set(authAdmin())
      .send({ valor: 'No existe' })
      .expect(404);
    await http
      .patch(`/admin/atributos/${materialId}/valores/999999999/estado`)
      .set(authAdmin())
      .send({ estado: 'Activo' })
      .expect(404);
    await crearValor(999999999, { valor: 'No existe' }).expect(404);
  });

  it('no expone PUT ni DELETE (404)', async () => {
    await http.put(`/admin/atributos/${materialId}`).set(authAdmin()).send({ nombre: 'X' }).expect(404);
    await http.delete(`/admin/atributos/${materialId}`).set(authAdmin()).expect(404);
    await http
      .delete(`/admin/atributos/${materialId}/valores/${valorMaterialId}`)
      .set(authAdmin())
      .expect(404);
  });

  it('los triggers reales bloquean el borrado directo de atributos y valores', async () => {
    const basura = await prisma.atributo.create({
      data: { nombre: `Basura ${sufijo}` },
      select: { idAtributo: true },
    });
    const valorBasura = await prisma.valorAtributo.create({
      data: { idAtributo: basura.idAtributo, valor: 'Basura' },
      select: { idValor: true },
    });

    await expect(
      prisma.valorAtributo.delete({ where: { idValor: valorBasura.idValor } }),
    ).rejects.toThrow('No se permite borrar registros de valor_atributo');
    await expect(
      prisma.atributo.delete({ where: { idAtributo: basura.idAtributo } }),
    ).rejects.toThrow('No se permite borrar registros de atributo');
  });
});
