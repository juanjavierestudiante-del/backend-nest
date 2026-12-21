import { Module } from '@nestjs/common';
import { ProductosModule } from '../productos/productos.module.js';
import { ImportadorController } from './importador.controller.js';
import { ImportadorService } from './importador.service.js';
import { FichaApprovalService } from './approval/ficha-approval.service.js';
import { FichaDefinitiveSelectionApprovalProvider } from './approval/ficha-definitive-selection-approval.provider.js';
import { ImportadorDraftStore } from './drafts/importador-draft.store.js';
import {
  DEFINITIVE_SELECTION_APPROVAL_PROVIDER,
  DefinitiveSelectionService,
} from './images/definitive-selection.service.js';
import { ImagePreparationStore } from './images/image-preparation.store.js';
import { ExploratoryImageSearchService } from './images/exploratory-image-search.service.js';
import { ImagePreviewProcessor } from './images/image-preview.processor.js';
import { ImagePreviewService } from './images/image-preview.service.js';
import {
  ExplicitOriginPreviewSourceResolver,
  IMAGE_PREVIEW_SOURCE_RESOLVER,
} from './images/image-preview.source.js';
import {
  IMAGE_PREVIEW_DNS_RESOLVER,
  DisabledPreviewDnsResolver,
  ImagePreviewSsrfPolicy,
} from './images/image-preview.ssrf-policy.js';
import {
  DisabledImagePreviewTransport,
  IMAGE_PREVIEW_TRANSPORT,
} from './images/image-preview.transport.js';
import { IMAGE_SEARCH_PROVIDER } from './images/image-search.provider.js';
import { FixtureImageSearchProvider } from './images/fixture-image-search.provider.js';
import { OpenCodeClient } from './opencode/opencode.client.js';
import { OpenCodeManagerService } from './opencode/opencode.manager.js';
import { CatalogContextService } from './proposals/catalog-context.service.js';
import { ImportadorProductContextService } from './products/importador-product-context.service.js';
import { ImportadorPublishService } from './publication/importador-publish.service.js';
import { ProposalValidatorService } from './proposals/proposal-validator.service.js';
import { ProposalMergeService } from './proposals/proposal-merge.service.js';
import { ProposalStateValidatorService } from './proposals/proposal-state-validator.service.js';
import { ImportadorProposalService } from './proposals/importador-proposal.service.js';

@Module({
  imports: [ProductosModule],
  controllers: [ImportadorController],
  providers: [
    ImportadorDraftStore,
    OpenCodeClient,
    OpenCodeManagerService,
    CatalogContextService,
    ImportadorProductContextService,
    ProposalValidatorService,
    ProposalMergeService,
    ProposalStateValidatorService,
    ImportadorProposalService,
    ImportadorPublishService,
    ImportadorService,
    FichaApprovalService,
    ImagePreparationStore,
    ExploratoryImageSearchService,
    ImagePreviewProcessor,
    {
      provide: IMAGE_PREVIEW_DNS_RESOLVER,
      useFactory: () => new DisabledPreviewDnsResolver(),
    },
    {
      provide: IMAGE_PREVIEW_TRANSPORT,
      useFactory: () => new DisabledImagePreviewTransport(),
    },
    {
      provide: IMAGE_PREVIEW_SOURCE_RESOLVER,
      useFactory: () => new ExplicitOriginPreviewSourceResolver(),
    },
    ImagePreviewSsrfPolicy,
    ImagePreviewService,
    {
      provide: IMAGE_SEARCH_PROVIDER,
      useFactory: () => new FixtureImageSearchProvider(),
    },
    FichaDefinitiveSelectionApprovalProvider,
    {
      provide: DEFINITIVE_SELECTION_APPROVAL_PROVIDER,
      useExisting: FichaDefinitiveSelectionApprovalProvider,
    },
    DefinitiveSelectionService,
  ],
  exports: [ImportadorService],
})
export class ImportadorModule {}
