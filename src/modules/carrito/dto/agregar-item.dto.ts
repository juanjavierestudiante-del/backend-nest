import { ApiProperty } from '@nestjs/swagger';
import { IsInt, Min } from 'class-validator';

/**
 * Input for POST /carrito/items. The price, list and user always come from the
 * server. The upper cap is enforced in the service (409) over the RESULTING
 * quantity, not just the delta.
 */
export class AgregarItemCarritoDto {
  @ApiProperty({ description: 'Variant of the product.' })
  @IsInt()
  @Min(1)
  idVariante!: number;

  @ApiProperty({ description: 'Presentation of the same product.' })
  @IsInt()
  @Min(1)
  idPresentacion!: number;

  @ApiProperty({ description: 'Quantity in physical units.' })
  @IsInt()
  @Min(1)
  cantidad!: number;
}
