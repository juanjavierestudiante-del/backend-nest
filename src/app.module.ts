import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';
import { APP_GUARD } from '@nestjs/core';
import { LoggerModule } from 'nestjs-pino';
import { validateEnv } from './config/env.validation.js';
import { PINO_REDACT_PATHS } from './config/logger.config.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { UsersModule } from './modules/users/users.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { PedidosModule } from './modules/pedidos/pedidos.module.js';
import { CarritoModule } from './modules/carrito/carrito.module.js';
import { InventarioModule } from './modules/inventario/inventario.module.js';
import { CategoriasModule } from './modules/categorias/categorias.module.js';
import { MarcasModule } from './modules/marcas/marcas.module.js';
import { AtributosModule } from './modules/atributos/atributos.module.js';
import { EntregaModule } from './modules/entrega/entrega.module.js';
import { ProductosModule } from './modules/productos/productos.module.js';
import { CatalogoModule } from './modules/catalogo/catalogo.module.js';
import { ImagenesModule } from './modules/imagenes/imagenes.module.js';
import { ImportadorModule } from './modules/importador/importador.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { JwtAuthGuard } from './modules/auth/jwt-auth.guard.js';
import { RolesGuard } from './common/guards/roles.guard.js';
import { isImportadorEnabled } from './config/importador-enabled.js';

export function getImportadorModules(enabled: boolean): Array<typeof ImportadorModule> {
  return enabled ? [ImportadorModule] : [];
}

const importadorModules = getImportadorModules(isImportadorEnabled());

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateEnv,
    }),
    LoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        pinoHttp: {
          level: config.get<string>('NODE_ENV') === 'production' ? 'info' : 'debug',
          transport:
            config.get<string>('NODE_ENV') !== 'production'
              ? { target: 'pino-pretty', options: { singleLine: true } }
              : undefined,
          redact: PINO_REDACT_PATHS,
        },
      }),
    }),
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 100 }]),
    PrismaModule,
    UsersModule,
    AuthModule,
    PedidosModule,
    CarritoModule,
    InventarioModule,
    CategoriasModule,
    MarcasModule,
    AtributosModule,
    EntregaModule,
    ProductosModule,
    CatalogoModule,
    ImagenesModule,
    ...importadorModules,
    HealthModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule {}
