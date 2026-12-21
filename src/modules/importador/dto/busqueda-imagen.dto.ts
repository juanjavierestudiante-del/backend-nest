import { ApiProperty } from '@nestjs/swagger';
import { PaginacionMetaDto } from '../../../common/dto/paginacion.dto.js';
import type {
  CombinedSearchStrategy,
  ImageCandidatePreviewStatus,
  ImageCandidateStatus,
  ImageLicenseStatus,
  ImageLicenseVerification,
  ImageMatchQuality,
  ImageSearchExecutionMode,
  ImageSearchMode,
  ImageSearchPurpose,
  TextMatchStrategy,
  VisualSimilarityMode,
} from '../images/image-preparation.types.js';

export class BusquedaImagenLegacyDto {
  @ApiProperty({ enum: [1, 2] })
  schemaVersion!: 1 | 2;

  @ApiProperty({ enum: ['exact', 'broad'] })
  similarity!: 'exact' | 'broad';

  @ApiProperty({
    enum: ['text_only', 'visual_only', 'combined_native', 'combined_merged'],
    nullable: true,
  })
  executionMode!: 'text_only' | 'visual_only' | 'combined_native' | 'combined_merged' | null;
}

export class BusquedaImagenResumenDto {
  @ApiProperty() id!: string;

  @ApiProperty({ enum: ['exploratory', 'definitive'] })
  purpose!: ImageSearchPurpose;

  @ApiProperty({ enum: ['text', 'visual', 'combined'] })
  mode!: ImageSearchMode;

  @ApiProperty({ enum: ['current', 'legacy_migrated'] })
  recordOrigin!: 'current' | 'legacy_migrated';

  @ApiProperty({ enum: ['complete', 'incomplete_legacy'] })
  interpretationStatus!: 'complete' | 'incomplete_legacy';

  @ApiProperty({ nullable: true })
  provider!: string | null;

  @ApiProperty({ type: [String] })
  providers!: string[];

  @ApiProperty({ nullable: true })
  text!: string | null;

  @ApiProperty({ enum: ['all_terms', 'any_terms'], nullable: true })
  textMatch!: TextMatchStrategy | null;

  @ApiProperty({ enum: ['exact', 'broad'], nullable: true })
  visualSimilarity!: VisualSimilarityMode | null;

  @ApiProperty({ enum: ['native', 'fused'], nullable: true })
  combinedStrategy!: CombinedSearchStrategy | null;

  @ApiProperty({
    enum: ['text_only', 'visual_only', 'combined_native', 'combined_fused'],
    nullable: true,
  })
  executionMode!: ImageSearchExecutionMode | null;

  @ApiProperty({ type: BusquedaImagenLegacyDto, nullable: true })
  legacy!: BusquedaImagenLegacyDto | null;

  @ApiProperty({ nullable: true })
  repeatedFromSearchId!: string | null;

  @ApiProperty({
    description: 'Fingerprint canónico de la ficha asociado por el backend',
    nullable: true,
  })
  fichaFingerprint!: string | null;

  @ApiProperty() createdAt!: string;
  @ApiProperty() candidateCount!: number;
  @ApiProperty() availableCount!: number;
  @ApiProperty() discardedCount!: number;
  @ApiProperty() repeatable!: boolean;

  @ApiProperty({
    enum: ['legacy_incomplete', 'unsupported_mode', 'invalid_text_contract'],
    nullable: true,
  })
  repeatBlockedReason!:
    | 'legacy_incomplete'
    | 'unsupported_mode'
    | 'invalid_text_contract'
    | null;
}

export class BusquedasImagenPaginadasDto {
  @ApiProperty({ type: [BusquedaImagenResumenDto] })
  data!: BusquedaImagenResumenDto[];

  @ApiProperty({ type: PaginacionMetaDto })
  meta!: PaginacionMetaDto;
}

export class CoincidenciaImagenDto {
  @ApiProperty({ enum: ['exact', 'approximate', 'broad', 'ambiguous'] })
  quality!: ImageMatchQuality;

  @ApiProperty({ nullable: true })
  score!: number | null;

  @ApiProperty({ type: [String] })
  labels!: string[];
}

export class LicenciaImagenDto {
  @ApiProperty({
    enum: ['unknown', 'commercial', 'attribution_required', 'not_allowed'],
  })
  status!: ImageLicenseStatus;

  @ApiProperty({ nullable: true })
  name!: string | null;

  @ApiProperty({ nullable: true })
  url!: string | null;

  @ApiProperty({ nullable: true })
  attribution!: string | null;

  @ApiProperty({ enum: ['not_verified', 'provider_reported'] })
  verification!: ImageLicenseVerification;
}

export class OrigenCandidatoImagenDto {
  @ApiProperty() provider!: string;
  @ApiProperty() providerResultId!: string;
  @ApiProperty() sourcePageUrl!: string;
  @ApiProperty() originalImageUrl!: string;

  @ApiProperty({
    description:
      'Fuente explícita de previsualización de este origen; null si no existe. No es una miniatura local.',
    nullable: true,
  })
  previewImageUrl!: string | null;

  @ApiProperty({ enum: ['text', 'visual', 'combined'] })
  modality!: 'text' | 'visual' | 'combined';

  @ApiProperty({ type: CoincidenciaImagenDto })
  match!: CoincidenciaImagenDto;

  @ApiProperty({ type: LicenciaImagenDto })
  license!: LicenciaImagenDto;
}

export class ThumbnailImagenDto {
  @ApiProperty() fileId!: string;
  @ApiProperty() mime!: string;
  @ApiProperty() size!: number;
  @ApiProperty({ nullable: true })
  sha256!: string | null;
}

export class CandidatoImagenDto {
  @ApiProperty() id!: string;
  @ApiProperty() searchId!: string;
  @ApiProperty() provider!: string;

  @ApiProperty({ enum: ['available', 'discarded'] })
  status!: ImageCandidateStatus;

  @ApiProperty({ nullable: true })
  discardedAt!: string | null;

  @ApiProperty({ nullable: true })
  title!: string | null;

  @ApiProperty({ nullable: true })
  author!: string | null;

  @ApiProperty({ type: CoincidenciaImagenDto })
  match!: CoincidenciaImagenDto;

  @ApiProperty({ type: LicenciaImagenDto })
  license!: LicenciaImagenDto;

  @ApiProperty({ type: [OrigenCandidatoImagenDto] })
  origins!: OrigenCandidatoImagenDto[];

  @ApiProperty({ type: ThumbnailImagenDto, nullable: true })
  thumbnail!: ThumbnailImagenDto | null;

  @ApiProperty({ enum: ['not_downloaded', 'cached'] })
  previewStatus!: ImageCandidatePreviewStatus;

  @ApiProperty() createdAt!: string;
}

export class BusquedaImagenDetalleDataDto {
  @ApiProperty() preparationRevision!: number;

  @ApiProperty({ type: BusquedaImagenResumenDto })
  search!: BusquedaImagenResumenDto;

  @ApiProperty({ type: [CandidatoImagenDto] })
  candidates!: CandidatoImagenDto[];
}

export class BusquedaImagenDetalleDto {
  @ApiProperty({ type: BusquedaImagenDetalleDataDto })
  data!: BusquedaImagenDetalleDataDto;
}

export class RepetirBusquedaImagenDataDto {
  @ApiProperty() sourceSearchId!: string;
  @ApiProperty() repeatedFromSearchId!: string;

  @ApiProperty({ type: BusquedaImagenResumenDto })
  search!: BusquedaImagenResumenDto;

  @ApiProperty({ type: [CandidatoImagenDto] })
  candidates!: CandidatoImagenDto[];

  @ApiProperty({ nullable: true })
  currentFichaFingerprint!: string | null;

  @ApiProperty() verifiable!: boolean;
  @ApiProperty() outdated!: boolean;
  @ApiProperty() replayed!: boolean;
}

export class RepetirBusquedaImagenRespuestaDto {
  @ApiProperty({ type: RepetirBusquedaImagenDataDto })
  data!: RepetirBusquedaImagenDataDto;
}

export class DescartarCandidatoImagenDataDto {
  @ApiProperty() searchId!: string;

  @ApiProperty({ type: CandidatoImagenDto })
  candidate!: CandidatoImagenDto;

  @ApiProperty() preparationRevision!: number;
  @ApiProperty() replayed!: boolean;
}

export class DescartarCandidatoImagenRespuestaDto {
  @ApiProperty({ type: DescartarCandidatoImagenDataDto })
  data!: DescartarCandidatoImagenDataDto;
}
