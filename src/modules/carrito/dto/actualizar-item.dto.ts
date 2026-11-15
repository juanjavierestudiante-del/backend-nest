import { ApiProperty } from '@nestjs/swagger';
import { IsInt, Min } from 'class-validator';

/**
 * Input for PATCH /carrito/items/:idDetalle. The quantity is ABSOLUTE: it
 * replaces the line, it is never added. The upper cap is enforced in the
 * service (409) so the endpoint can explain the limit instead of hiding it
 * behind a validation error.
 */
export class ActualizarItemCarritoDto {
  @ApiProperty({ description: 'Absolute quantity in physical units.' })
  @IsInt()
  @Min(1)
  cantidad!: number;
}
