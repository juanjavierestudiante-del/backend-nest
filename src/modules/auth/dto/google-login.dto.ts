import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString } from 'class-validator';

export class GoogleLoginDto {
  @ApiProperty({ description: 'ID token emitted by Google Identity Services' })
  @IsString()
  @IsNotEmpty()
  credential!: string;
}
