import { Module } from '@nestjs/common';
import { AccessLogAdminController } from './access-log-admin.controller.js';
import { AccessLogService } from './access-log.service.js';

@Module({
  controllers: [AccessLogAdminController],
  providers: [AccessLogService],
  exports: [AccessLogService],
})
export class AuditoriaModule {}
