import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { UsersController } from './users.controller.js';
import { UsersService } from './users.service.js';

describe('UsersController health endpoints', () => {
  let app: INestApplication;
  let usersService: { pingDatabase: jest.Mock };

  beforeAll(async () => {
    usersService = { pingDatabase: jest.fn() };
    const moduleRef = await Test.createTestingModule({
      controllers: [UsersController],
      providers: [{ provide: UsersService, useValue: usersService }],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('keeps the liveness contract at GET /users/health', async () => {
    await request(app.getHttpServer())
      .get('/users/health')
      .expect(200)
      .expect({ status: 'ok' });
    expect(usersService.pingDatabase).not.toHaveBeenCalled();
  });

  it('returns 200 at readiness when SELECT 1 works', async () => {
    usersService.pingDatabase.mockResolvedValue(true);

    await request(app.getHttpServer())
      .get('/users/health/ready')
      .expect(200)
      .expect({ status: 'ok', database: 'up' });
  });

  it('returns 503 at readiness when the database is unavailable', async () => {
    usersService.pingDatabase.mockResolvedValue(false);

    const res = await request(app.getHttpServer())
      .get('/users/health/ready')
      .expect(503);

    expect(res.body).toEqual({ status: 'error', database: 'down' });
    expect(res.body).not.toHaveProperty('message');
    expect(res.body).not.toHaveProperty('stack');
    expect(res.body).not.toHaveProperty('error');
  });
});
