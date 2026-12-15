import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiConsumes,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { RolUsuario } from '@prisma/client';
import { createReadStream } from 'node:fs';
import type { Response } from 'express';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { ImportadorService } from './importador.service.js';
import { CrearBorradorDto, ActualizarBorradorDto } from './dto/crear-borrador.dto.js';
import { EnviarMensajeDto } from './dto/enviar-mensaje.dto.js';
import {
  ActualizarAtributoPropuestaDto,
  ActualizarPresentacionPropuestaDto,
  ActualizarProductoPropuestaDto,
  ActualizarVariantePropuestaDto,
  CrearVariantePropuestaDto,
  SolicitarPropuestaDto,
} from './dto/proposal.dto.js';
import type { ProposalStatus } from './importador.types.js';

@ApiTags('importador')
@ApiBearerAuth()
@Roles(RolUsuario.ADMIN)
@Controller('admin/importador')
export class ImportadorController {
  constructor(private readonly importador: ImportadorService) {}

  @Get('status')
  @ApiOkResponse()
  async status(): Promise<{ data: ReturnType<ImportadorService['getOpenCodeStatus']> }> {
    return { data: this.importador.getOpenCodeStatus() };
  }

  @Post('opencode/start')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOkResponse()
  async startOpenCode(): Promise<{ data: ReturnType<ImportadorService['getOpenCodeStatus']> }> {
    return { data: await this.importador.startOpenCode() };
  }

  @Post('opencode/stop')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOkResponse()
  async stopOpenCode(): Promise<{ data: ReturnType<ImportadorService['getOpenCodeStatus']> }> {
    return { data: await this.importador.stopOpenCode() };
  }

  @Post('opencode/restart')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOkResponse()
  async restartOpenCode(): Promise<{ data: ReturnType<ImportadorService['getOpenCodeStatus']> }> {
    return { data: await this.importador.restartOpenCode() };
  }

  @Post('drafts')
  @ApiCreatedResponse()
  async createDraft(@Body() dto: CrearBorradorDto): Promise<{ data: unknown }> {
    return { data: await this.importador.createDraft(dto.name, dto.initialMessage) };
  }

  @Get('drafts')
  @ApiOkResponse()
  async listDrafts(): Promise<{ data: unknown }> {
    return { data: await this.importador.listDrafts() };
  }

  @Get('drafts/:id')
  @ApiOkResponse()
  async getDraft(@Param('id') id: string): Promise<{ data: unknown }> {
    return { data: await this.importador.getDraft(id) };
  }

  @Patch('drafts/:id')
  @ApiOkResponse()
  async updateDraft(
    @Param('id') id: string,
    @Body() dto: ActualizarBorradorDto,
  ): Promise<{ data: unknown }> {
    return {
      data: await this.importador.updateDraft(
        id,
        { name: dto.name, initialMessage: dto.initialMessage },
        dto.revision,
      ),
    };
  }

  @Delete('drafts/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  async deleteDraft(@Param('id') id: string): Promise<void> {
    await this.importador.deleteDraft(id);
  }

  @Post('drafts/:id/attachments')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 10 * 1024 * 1024, files: 1 },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiCreatedResponse()
  async uploadAttachment(
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File,
  ): Promise<{ data: unknown }> {
    return { data: await this.importador.addAttachment(id, file) };
  }

  @Delete('drafts/:id/attachments/:attachmentId')
  @ApiOkResponse()
  async removeAttachment(
    @Param('id') id: string,
    @Param('attachmentId') attachmentId: string,
  ): Promise<{ data: unknown }> {
    return { data: await this.importador.removeAttachment(id, attachmentId) };
  }

  @Get('drafts/:id/attachments/:attachmentId')
  @ApiOkResponse()
  async getAttachment(
    @Param('id') id: string,
    @Param('attachmentId') attachmentId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.importador.getAttachment(id, attachmentId);
    res.set({
      'Content-Type': file.attachment.mime,
      'Content-Length': String(file.attachment.size),
      'Content-Disposition': `inline; filename="adjunto"`,
      'Cache-Control': 'private, max-age=3600',
    });
    return new StreamableFile(createReadStream(file.filePath));
  }

  @Post('drafts/:id/session')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiCreatedResponse()
  async createSession(@Param('id') id: string): Promise<{ data: unknown }> {
    return { data: await this.importador.ensureSession(id) };
  }

  @Post('drafts/:id/proposals/generate')
  @HttpCode(HttpStatus.ACCEPTED)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiCreatedResponse()
  async generateProposal(
    @Param('id') id: string,
    @Body() dto: SolicitarPropuestaDto,
  ): Promise<{ data: { runId: string } }> {
    const result = await this.importador.requestProposal(id, 'generate', dto.attachmentIds);
    return { data: { runId: result.runId } };
  }

  @Post('drafts/:id/proposals/retry')
  @HttpCode(HttpStatus.ACCEPTED)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiCreatedResponse()
  async retryProposal(
    @Param('id') id: string,
    @Body() dto: SolicitarPropuestaDto,
  ): Promise<{ data: { runId: string } }> {
    const result = await this.importador.requestProposal(id, 'retry', dto.attachmentIds);
    return { data: { runId: result.runId } };
  }

  @Patch('drafts/:id/proposals/product')
  @ApiOkResponse()
  async updateProposalProduct(
    @Param('id') id: string,
    @Body() dto: ActualizarProductoPropuestaDto,
  ): Promise<{ data: unknown }> {
    return {
      data: await this.importador.updateProposalProduct(id, {
        status: dto.status as ProposalStatus | undefined,
        name: dto.name,
        shortDescription: dto.shortDescription,
        categoryStatus: dto.categoryStatus as ProposalStatus | undefined,
        usePendingSuggestion: dto.usePendingSuggestion,
      }),
    };
  }

  @Patch('drafts/:id/proposals/attributes/:attributeId')
  @ApiOkResponse()
  async updateProposalAttribute(
    @Param('id') id: string,
    @Param('attributeId') attributeId: string,
    @Body() dto: ActualizarAtributoPropuestaDto,
  ): Promise<{ data: unknown }> {
    return {
      data: await this.importador.updateProposalAttribute(id, attributeId, {
        status: dto.status as ProposalStatus | undefined,
        name: dto.name,
        value: dto.value,
        type: dto.type,
        usePendingSuggestion: dto.usePendingSuggestion,
        dismissPendingSuggestion: dto.dismissPendingSuggestion,
      }),
    };
  }

  @Patch('drafts/:id/proposals/variants/:variantId')
  @ApiOkResponse()
  async updateProposalVariant(
    @Param('id') id: string,
    @Param('variantId') variantId: string,
    @Body() dto: ActualizarVariantePropuestaDto,
  ): Promise<{ data: unknown }> {
    return {
      data: await this.importador.updateProposalVariant(id, variantId, {
        status: dto.status as ProposalStatus | undefined,
        name: dto.name,
        differentiators: dto.differentiators?.map((diff) => ({
          attribute: diff.attribute,
          value: diff.value ?? null,
        })),
      }),
    };
  }

  @Post('drafts/:id/proposals/variants')
  @ApiCreatedResponse()
  async createProposalVariant(
    @Param('id') id: string,
    @Body() dto: CrearVariantePropuestaDto,
  ): Promise<{ data: unknown }> {
    return {
      data: await this.importador.createProposalVariant(id, {
        name: dto.name,
        differentiators: dto.differentiators.map((diff) => ({
          attribute: diff.attribute,
          value: diff.value ?? null,
        })),
        reason: dto.reason,
      }),
    };
  }

  @Patch('drafts/:id/proposals/presentations/:presentationId')
  @ApiOkResponse()
  async updateProposalPresentation(
    @Param('id') id: string,
    @Param('presentationId') presentationId: string,
    @Body() dto: ActualizarPresentacionPropuestaDto,
  ): Promise<{ data: unknown }> {
    return {
      data: await this.importador.updateProposalPresentation(id, presentationId, {
        status: dto.status as ProposalStatus | undefined,
        name: dto.name,
        reason: dto.reason,
        unitsReference: dto.unitsReference,
        minimum: dto.minimum,
        step: dto.step,
      }),
    };
  }

  @Post('drafts/:id/messages')
  @HttpCode(HttpStatus.ACCEPTED)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiCreatedResponse()
  async sendMessage(
    @Param('id') id: string,
    @Body() dto: EnviarMensajeDto,
  ): Promise<{ data: { runId: string } }> {
    const result = await this.importador.sendMessage(id, dto);
    return { data: { runId: result.runId } };
  }

  @Get('drafts/:id/messages')
  @ApiOkResponse()
  async getMessages(@Param('id') id: string): Promise<{ data: unknown }> {
    const draft = await this.importador.getDraft(id);
    return { data: draft.messages };
  }

  @Get('drafts/:id/runs/:runId')
  @ApiOkResponse()
  async getRun(
    @Param('id') id: string,
    @Param('runId') runId: string,
  ): Promise<{ data: unknown }> {
    return { data: this.importador.getRun(id, runId) };
  }

  @Post('drafts/:id/cancel')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOkResponse()
  async cancel(@Param('id') id: string): Promise<{ data: unknown }> {
    return { data: await this.importador.cancel(id) };
  }
}
