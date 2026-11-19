import { Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { v2 as cloudinary, UploadApiResponse } from 'cloudinary';
import streamifier from 'streamifier';

export interface ResultadoSubidaCloudinary {
  publicId: string;
  url: string;
}

@Injectable()
export class CloudinaryService {
  private readonly logger = new Logger(CloudinaryService.name);

  constructor(private readonly configService: ConfigService) {
    const cloudName = this.configService.get<string>('CLOUDINARY_CLOUD_NAME');
    const apiKey = this.configService.get<string>('CLOUDINARY_API_KEY');
    const apiSecret = this.configService.get<string>('CLOUDINARY_API_SECRET');

    cloudinary.config({
      cloud_name: cloudName,
      api_key: apiKey,
      api_secret: apiSecret,
      secure: true,
    });
  }

  subirImagen(buffer: Buffer, carpeta = 'productos'): Promise<ResultadoSubidaCloudinary> {
    return new Promise((resolve, reject) => {
      const uploadStream = cloudinary.uploader.upload_stream(
        { folder: carpeta },
        (error, result?: UploadApiResponse) => {
          if (error || !result) {
            this.logger.error('Error al subir imagen a Cloudinary', error);
            return reject(error || new InternalServerErrorException('Error en subida a Cloudinary'));
          }
          resolve({
            publicId: result.public_id,
            url: result.secure_url,
          });
        },
      );

      streamifier.createReadStream(buffer).pipe(uploadStream);
    });
  }

  async borrarImagen(publicId: string): Promise<void> {
    try {
      await cloudinary.uploader.destroy(publicId);
    } catch (error) {
      this.logger.warn(`No se pudo eliminar la imagen en Cloudinary: ${publicId}`, error);
    }
  }
}
