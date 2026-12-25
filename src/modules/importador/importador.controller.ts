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
  Query,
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
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { ImportadorService } from './importador.service.js';
import {
  BuscarProductosImportadorDto,
  CrearBorradorDto,
  ActualizarBorradorDto,
} from './dto/crear-borrador.dto.js';
import { EnviarMensajeDto } from './dto/enviar-mensaje.dto.js';
import { IngestarPropuestaExternaDto } from './dto/ingestar-propuesta-externa.dto.js';
import { CrearAtributoLibrePropuestaDto } from './dto/crear-atributo-libre-propuesta.dto.js';
import { PublicarProductoDto } from './dto/publicar-producto.dto.js';
import { CrearBusquedaImagenExploratoriaDto } from './dto/exploratory-image-search.dto.js';
import {
  BusquedaImagenDetalleDto,
  BusquedasImagenPaginadasDto,
  DescartarCandidatoImagenRespuestaDto,
  RepetirBusquedaImagenRespuestaDto,
} from './dto/busqueda-imagen.dto.js';
import { RepetirBusquedaImagenDto } from './dto/repetir-busqueda-imagen.dto.js';
import { DescartarCandidatoImagenDto } from './dto/descartar-candidato-imagen.dto.js';
import { SolicitarPrevisualizacionImagenDto } from './dto/solicitar-previsualizacion-imagen.dto.js';
import { PrevisualizacionCandidatoRespuestaDto } from './dto/previsualizacion-imagen.dto.js';
import { PaginacionDto } from '../../common/dto/paginacion.dto.js';
import {
  ActualizarAtributoPropuestaDto,
  ActualizarEjeVariantePropuestaDto,
  ActualizarPresentacionPropuestaDto,
  ActualizarProductoPropuestaDto,
  ActualizarVariantePropuestaDto,
  AprobarFichaPropuestaDto,
  CrearAtributoPropuestaDto,
  CrearPresentacionPropuestaDto,
  CrearVariantePropuestaDto,
  EstablecerCategoriaPropuestaDto,
  SolicitarPropuestaDto,
} from './dto/proposal.dto.js';
import type { ProposalRegenerationScope, ProposalStatus } from './importador.types.js';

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
    return {
      data: await this.importador.createDraft(dto.name, dto.initialMessage, {
        mode: dto.mode,
        productId: dto.productId,
      }),
    };
  }

  @Get('products')
  @ApiOkResponse()
  async listProducts(
    @Query() query: BuscarProductosImportadorDto,
  ): Promise<{ data: unknown }> {
    return {
      data: await this.importador.searchProducts(query.search, query.limit),
    };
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
    const result = await this.importador.requestProposal(
      id,
      'generate',
      dto.attachmentIds,
      {
        scope: dto.scope as ProposalRegenerationScope | undefined,
        instruction: dto.instruction,
      },
    );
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
    const result = await this.importador.requestProposal(
      id,
      'retry',
      dto.attachmentIds,
      {
        scope: dto.scope as ProposalRegenerationScope | undefined,
        instruction: dto.instruction,
      },
    );
    return { data: { runId: result.runId } };
  }

  @Post('drafts/:id/proposals/external')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse()
  async ingestExternalProposal(
    @Param('id') id: string,
    @Body() dto: IngestarPropuestaExternaDto,
  ): Promise<{ data: unknown }> {
    return {
      data: await this.importador.ingestExternalProposal(id, {
        text: dto.text,
        scope: dto.scope as ProposalRegenerationScope | undefined,
        expectedRevision: dto.expectedRevision,
        instruction: dto.instruction,
      }),
    };
  }

  @Post('drafts/:id/proposals/attributes/custom')
  @ApiCreatedResponse()
  async createCustomProposalAttribute(
    @Param('id') id: string,
    @Body() dto: CrearAtributoLibrePropuestaDto,
  ): Promise<{ data: unknown }> {
    return {
      data: await this.importador.createCustomProposalAttribute(id, {
        name: dto.name,
        value: dto.value,
        type: dto.type,
        reason: dto.reason,
      }),
    };
  }

  @Post('drafts/:id/accept-all')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse()
  async acceptAllProposal(@Param('id') id: string): Promise<{ data: unknown }> {
    return { data: await this.importador.acceptAllProposal(id) };
  }

  @Post('drafts/:id/approve')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse()
  async approveFicha(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: AprobarFichaPropuestaDto,
  ): Promise<{ data: unknown }> {
    return {
      data: await this.importador.approveFicha(id, user, {
        expectedFingerprint: dto.expectedFingerprint,
        expectedRevision: dto.expectedRevision,
      }),
    };
  }

  @Post('drafts/:id/image-searches')
  @ApiCreatedResponse()
  async createExploratoryImageSearch(
    @Param('id') id: string,
    @Body() dto: CrearBusquedaImagenExploratoriaDto,
  ): Promise<{ data: unknown }> {
    return {
      data: await this.importador.searchExploratoryImages(id, {
        text: dto.text,
        textMatch: dto.textMatch,
        maxResults: dto.maxResults,
        idempotencyKey: dto.idempotencyKey,
      }),
    };
  }

  @Get('drafts/:id/image-searches')
  @ApiOkResponse({ type: BusquedasImagenPaginadasDto })
  async listExploratoryImageSearches(
    @Param('id') id: string,
    @Query() pagination: PaginacionDto,
  ): Promise<BusquedasImagenPaginadasDto> {
    return this.importador.listExploratoryImageSearches(id, pagination);
  }

  @Get('drafts/:id/image-searches/:searchId')
  @ApiOkResponse({ type: BusquedaImagenDetalleDto })
  async getExploratoryImageSearch(
    @Param('id') id: string,
    @Param('searchId') searchId: string,
  ): Promise<{ data: unknown }> {
    return {
      data: await this.importador.getExploratoryImageSearch(id, searchId),
    };
  }

  @Post('drafts/:id/image-searches/:searchId/repeat')
  @ApiCreatedResponse({ type: RepetirBusquedaImagenRespuestaDto })
  async repeatExploratoryImageSearch(
    @Param('id') id: string,
    @Param('searchId') searchId: string,
    @Body() dto: RepetirBusquedaImagenDto,
  ): Promise<{ data: unknown }> {
    return {
      data: await this.importador.repeatExploratoryImageSearch(id, searchId, {
        idempotencyKey: dto.idempotencyKey,
        maxResults: dto.maxResults,
      }),
    };
  }

  @Post('drafts/:id/image-searches/:searchId/candidates/:candidateId/discard')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: DescartarCandidatoImagenRespuestaDto })
  async discardExploratoryImageCandidate(
    @Param('id') id: string,
    @Param('searchId') searchId: string,
    @Param('candidateId') candidateId: string,
    @Body() dto: DescartarCandidatoImagenDto,
  ): Promise<{ data: unknown }> {
    return {
      data: await this.importador.discardExploratoryImageCandidate(
        id,
        searchId,
        candidateId,
        {
          expectedRevision: dto.expectedRevision,
          idempotencyKey: dto.idempotencyKey,
        },
      ),
    };
  }

  @Post('drafts/:id/image-searches/:searchId/candidates/:candidateId/preview')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: PrevisualizacionCandidatoRespuestaDto })
  async requestExploratoryImageCandidatePreview(
    @Param('id') id: string,
    @Param('searchId') searchId: string,
    @Param('candidateId') candidateId: string,
    @Body() dto: SolicitarPrevisualizacionImagenDto,
  ): Promise<{ data: unknown }> {
    return {
      data: await this.importador.requestImageCandidatePreview(
        id,
        searchId,
        candidateId,
        { idempotencyKey: dto.idempotencyKey, origin: dto.origin },
      ),
    };
  }

  @Get('drafts/:id/image-searches/:searchId/candidates/:candidateId/preview')
  @ApiOkResponse({
    description: 'Miniatura WebP normalizada almacenada localmente',
    content: {
      'image/webp': {
        schema: { type: 'string', format: 'binary' },
      },
    },
  })
  async getExploratoryImageCandidatePreview(
    @Param('id') id: string,
    @Param('searchId') searchId: string,
    @Param('candidateId') candidateId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const preview = await this.importador.getImageCandidatePreview(
      id,
      searchId,
      candidateId,
    );
    res.set({
      'Content-Type': preview.mime,
      'Content-Length': String(preview.size),
      'Content-Disposition': 'inline; filename="miniatura.webp"',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    return new StreamableFile(preview.bytes);
  }

  @Get('drafts/:id/snapshots')
  @ApiOkResponse()
  async listSnapshots(@Param('id') id: string): Promise<{ data: unknown }> {
    return { data: await this.importador.listFichaSnapshots(id) };
  }

  @Post('drafts/:id/publish')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse()
  async publishProduct(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: PublicarProductoDto,
  ): Promise<{ data: unknown }> {
    return {
      data: await this.importador.publishProduct(id, user, {
        confirmar: dto.confirmar,
        expectedFingerprint: dto.expectedFingerprint,
        expectedRevision: dto.expectedRevision,
        preciosPresentacion: dto.preciosPresentacion,
      }),
    };
  }

  @Get('drafts/:id/snapshots/:snapshotId')
  @ApiOkResponse()
  async getSnapshot(
    @Param('id') id: string,
    @Param('snapshotId') snapshotId: string,
  ): Promise<{ data: unknown }> {
    return { data: await this.importador.getFichaSnapshot(id, snapshotId) };
  }

  @Get('categories')
  @ApiOkResponse()
  async listCategories(): Promise<{ data: unknown }> {
    return { data: await this.importador.listCategoryOptions() };
  }

  @Get('attributes')
  @ApiOkResponse()
  async listAttributes(): Promise<{ data: unknown }> {
    return { data: await this.importador.listAttributeOptions() };
  }

  @Post('drafts/:id/proposals/attributes')
  @ApiCreatedResponse()
  async createProposalAttribute(
    @Param('id') id: string,
    @Body() dto: CrearAtributoPropuestaDto,
  ): Promise<{ data: unknown }> {
    return {
      data: await this.importador.createProposalAttribute(id, {
        idAtributo: dto.idAtributo,
        idValor: dto.idValor,
        reason: dto.reason,
      }),
    };
  }

  @Patch('drafts/:id/proposals/category')
  @ApiOkResponse()
  async updateProposalCategory(
    @Param('id') id: string,
    @Body() dto: EstablecerCategoriaPropuestaDto,
  ): Promise<{ data: unknown }> {
    return {
      data: await this.importador.updateProposalCategory(id, {
        idCategoria: dto.idCategoria,
        idCategoriaPadre: dto.idCategoriaPadre,
        name: dto.name,
        slug: dto.slug,
        status: dto.status as ProposalStatus | undefined,
      }),
    };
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
        brand: dto.brand,
        description: dto.description,
        categoryStatus: dto.categoryStatus as ProposalStatus | undefined,
        usePendingSuggestion: dto.usePendingSuggestion,
        dismissPendingSuggestion: dto.dismissPendingSuggestion,
      }),
    };
  }

  @Patch('drafts/:id/proposals/variant-axis')
  @ApiOkResponse()
  async updateProposalVariantAxis(
    @Param('id') id: string,
    @Body() dto: ActualizarEjeVariantePropuestaDto,
  ): Promise<{ data: unknown }> {
    return {
      data: await this.importador.updateProposalVariantAxis(id, {
        status: dto.status as ProposalStatus | undefined,
        attributeName: dto.attributeName,
        noVariantsConfirmed: dto.noVariantsConfirmed,
        usePendingSuggestion: dto.usePendingSuggestion,
        dismissPendingSuggestion: dto.dismissPendingSuggestion,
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
        order: dto.order,
        differentiators: dto.differentiators?.map((diff) => ({
          attribute: diff.attribute,
          value: diff.value ?? null,
        })),
        usePendingSuggestion: dto.usePendingSuggestion,
        dismissPendingSuggestion: dto.dismissPendingSuggestion,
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
        order: dto.order,
      }),
    };
  }

  @Post('drafts/:id/proposals/presentations')
  @ApiCreatedResponse()
  async createProposalPresentation(
    @Param('id') id: string,
    @Body() dto: CrearPresentacionPropuestaDto,
  ): Promise<{ data: unknown }> {
    return {
      data: await this.importador.createProposalPresentation(id, {
        name: dto.name,
        unitsReference: dto.unitsReference,
        minimum: dto.minimum,
        step: dto.step,
        order: dto.order,
        principal: dto.principal,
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
        order: dto.order,
        principal: dto.principal,
        usePendingSuggestion: dto.usePendingSuggestion,
        dismissPendingSuggestion: dto.dismissPendingSuggestion,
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
