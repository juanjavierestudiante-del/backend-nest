import { Module } from '@nestjs/common';
import { ImportadorController } from './importador.controller.js';
import { ImportadorService } from './importador.service.js';
import { ImportadorDraftStore } from './drafts/importador-draft.store.js';
import { OpenCodeClient } from './opencode/opencode.client.js';
import { OpenCodeManagerService } from './opencode/opencode.manager.js';
import { CatalogContextService } from './proposals/catalog-context.service.js';
import { ProposalValidatorService } from './proposals/proposal-validator.service.js';
import { ProposalMergeService } from './proposals/proposal-merge.service.js';
import { ProposalStateValidatorService } from './proposals/proposal-state-validator.service.js';
import { ImportadorProposalService } from './proposals/importador-proposal.service.js';

@Module({
  controllers: [ImportadorController],
  providers: [
    ImportadorDraftStore,
    OpenCodeClient,
    OpenCodeManagerService,
    CatalogContextService,
    ProposalValidatorService,
    ProposalMergeService,
    ProposalStateValidatorService,
    ImportadorProposalService,
    ImportadorService,
  ],
  exports: [ImportadorService],
})
export class ImportadorModule {}
