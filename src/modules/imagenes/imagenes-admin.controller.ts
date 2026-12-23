import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  UploadedFile,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiConsumes,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { RolUsuario } from '@prisma/client';
import { Roles } from '../../common/decorators/roles.decorator.js';
import {
  ImagenCategoriaDto,
  ImagenProductoDto,
  ImagenVarianteDto,
  ResultadoSubidaMultipleProductoDto,
  ResultadoSubidaMultipleVarianteDto,
  SubirImagenBodyDto,
} from './dto/imagenes.dto.js';
import { ImagenesService } from './imagenes.service.js';
import { GaleriaImagenesService } from './galeria-imagenes.service.js';
import {
  GaleriaImagenesRespuestaDto,
  ListarGaleriaImagenesDto,
} from './dto/galeria-imagenes.dto.js';

@ApiTags('imagenes-admin')
@ApiBearerAuth()
@Roles(RolUsuario.ADMIN)
@Controller('admin/imagenes')
export class ImagenesAdminController {
  constructor(
    private readonly imagenesService: ImagenesService,
    private readonly galeriaImagenesService: GaleriaImagenesService,
  ) {}

  @Get('galeria')
  @ApiOkResponse({ type: GaleriaImagenesRespuestaDto })
  listarGaleria(
    @Query() filtros: ListarGaleriaImagenesDto,
  ): Promise<GaleriaImagenesRespuestaDto> {
    return this.galeriaImagenesService.listarGaleria(filtros);
  }

  // ─── PRODUCTO ──────────────────────────────────────────────

  @Post('producto/:idProducto')
  @UseInterceptors(FileInterceptor('imagen'))
  @ApiConsumes('multipart/form-data')
  @ApiCreatedResponse({ type: ImagenProductoDto })
  subirImagenProducto(
    @Param('idProducto', ParseIntPipe) idProducto: number,
    @UploadedFile() archivo: Express.Multer.File,
    @Body() body: SubirImagenBodyDto,
  ): Promise<ImagenProductoDto> {
    return this.imagenesService.subirImagenProducto(
      idProducto,
      archivo,
      String(body?.principal) === 'true',
      Number(body?.ordenImagen || 1),
    );
  }

  @Post('producto/:idProducto/multiples')
  @UseInterceptors(FilesInterceptor('imagenes', 20))
  @ApiConsumes('multipart/form-data')
  @ApiCreatedResponse({ type: ResultadoSubidaMultipleProductoDto })
  subirMultiplesImagenesProducto(
    @Param('idProducto', ParseIntPipe) idProducto: number,
    @UploadedFiles() archivos: Express.Multer.File[],
  ): Promise<ResultadoSubidaMultipleProductoDto> {
    return this.imagenesService.subirMultiplesImagenesProducto(idProducto, archivos);
  }

  @Patch('producto/:id/principal')
  @ApiOkResponse({ type: ImagenProductoDto })
  marcarPrincipalProducto(
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ImagenProductoDto> {
    return this.imagenesService.marcarPrincipalProducto(id);
  }

  @Delete('producto/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  eliminarImagenProducto(@Param('id', ParseIntPipe) id: number): Promise<void> {
    return this.imagenesService.eliminarImagenProducto(id);
  }

  // ─── VARIANTE ──────────────────────────────────────────────

  @Post('variante/:idVariante')
  @UseInterceptors(FileInterceptor('imagen'))
  @ApiConsumes('multipart/form-data')
  @ApiCreatedResponse({ type: ImagenVarianteDto })
  subirImagenVariante(
    @Param('idVariante', ParseIntPipe) idVariante: number,
    @UploadedFile() archivo: Express.Multer.File,
    @Body() body: SubirImagenBodyDto,
  ): Promise<ImagenVarianteDto> {
    return this.imagenesService.subirImagenVariante(
      idVariante,
      archivo,
      String(body?.principal) === 'true',
      Number(body?.ordenImagen || 1),
    );
  }

  @Post('variante/:idVariante/multiples')
  @UseInterceptors(FilesInterceptor('imagenes', 20))
  @ApiConsumes('multipart/form-data')
  @ApiCreatedResponse({ type: ResultadoSubidaMultipleVarianteDto })
  subirMultiplesImagenesVariante(
    @Param('idVariante', ParseIntPipe) idVariante: number,
    @UploadedFiles() archivos: Express.Multer.File[],
  ): Promise<ResultadoSubidaMultipleVarianteDto> {
    return this.imagenesService.subirMultiplesImagenesVariante(idVariante, archivos);
  }

  @Patch('variante/:id/principal')
  @ApiOkResponse({ type: ImagenVarianteDto })
  marcarPrincipalVariante(
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ImagenVarianteDto> {
    return this.imagenesService.marcarPrincipalVariante(id);
  }

  @Delete('variante/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  eliminarImagenVariante(@Param('id', ParseIntPipe) id: number): Promise<void> {
    return this.imagenesService.eliminarImagenVariante(id);
  }

  // ─── CATEGORÍA ─────────────────────────────────────────────

  @Post('categoria/:idCategoria')
  @UseInterceptors(FileInterceptor('imagen'))
  @ApiConsumes('multipart/form-data')
  @ApiOkResponse({ type: ImagenCategoriaDto })
  subirImagenCategoria(
    @Param('idCategoria', ParseIntPipe) idCategoria: number,
    @UploadedFile() archivo: Express.Multer.File,
  ): Promise<ImagenCategoriaDto> {
    return this.imagenesService.subirImagenCategoria(idCategoria, archivo);
  }

  @Delete('categoria/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  eliminarImagenCategoria(@Param('id', ParseIntPipe) id: number): Promise<void> {
    return this.imagenesService.eliminarImagenCategoria(id);
  }
}
