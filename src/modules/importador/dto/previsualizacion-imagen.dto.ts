import { ApiProperty } from '@nestjs/swagger';
import { PREVIEW_OUTPUT_MIME } from '../images/image-preview.limits.js';

export class MiniaturaAlmacenadaDto {
  @ApiProperty() fileId!: string;
  @ApiProperty({ enum: [PREVIEW_OUTPUT_MIME] })
  mime!: typeof PREVIEW_OUTPUT_MIME;
  @ApiProperty() size!: number;
  @ApiProperty() sha256!: string;
}

export class PrevisualizacionCandidatoDataDto {
  @ApiProperty() searchId!: string;
  @ApiProperty() candidateId!: string;

  @ApiProperty({ enum: ['cached'] })
  previewStatus!: 'cached';

  @ApiProperty({ type: MiniaturaAlmacenadaDto })
  thumbnail!: MiniaturaAlmacenadaDto;

  @ApiProperty() width!: number;
  @ApiProperty() height!: number;
  @ApiProperty() generatedAt!: string;
  @ApiProperty() replayed!: boolean;
}

export class PrevisualizacionCandidatoRespuestaDto {
  @ApiProperty({ type: PrevisualizacionCandidatoDataDto })
  data!: PrevisualizacionCandidatoDataDto;
}
