import { Module } from '@nestjs/common';
import { CloudinaryService } from './cloudinary.service.js';
import { GaleriaImagenesService } from './galeria-imagenes.service.js';
import { ImagenesAdminController } from './imagenes-admin.controller.js';
import { ImagenesService } from './imagenes.service.js';

@Module({
  controllers: [ImagenesAdminController],
  providers: [CloudinaryService, ImagenesService, GaleriaImagenesService],
  exports: [CloudinaryService, ImagenesService],
})
export class ImagenesModule {}
