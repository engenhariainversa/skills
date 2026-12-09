import { Controller, Get, HttpCode, Param, Post, Res, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { memoryStorage } from 'multer';
import { CurrentUser, SessionGuard } from '../auth/session.guard';
import { REST_IP_THROTTLE } from '../common/app-throttler.guard';
import { AppError } from '../common/errors';
import { FilesService } from './files.service';
import { kindOf, MAX_UPLOAD_BYTES } from './sniff';

/**
 * Upload fora do GraphQL: multipart puro é mais simples para web e mobile. Campo `file`.
 * Download exige Bearer no header (nunca token na query: vai para log e Referer); o cliente
 * faz fetch + blob. A resposta é metadado, nunca o caminho em disco.
 * O ProblemFilter traduz o 413 do multer ("File too large") para FILE_TOO_LARGE.
 */
@Controller('files')
@UseGuards(SessionGuard)
@Throttle(REST_IP_THROTTLE)
export class FilesController {
  constructor(private readonly files: FilesService) {}

  @Post()
  @HttpCode(201)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
      // Recusa pelo tipo declarado antes de ler o corpo; o tipo real é conferido pelos bytes no service.
      fileFilter: (_req, file, cb) => (kindOf(file.mimetype) ? cb(null, true) : cb(new AppError('FILE_TYPE_UNSUPPORTED'), false)),
    }),
  )
  async upload(@UploadedFile() file: Express.Multer.File | undefined, @CurrentUser() user: { id: string }) {
    if (!file) throw new AppError('VALIDATION_FAILED', { field: 'file' });
    // O service: sniffMimeType(file.buffer) -> recusa se null ou de outro kind; confere o limite
    // do kind; grava pelo StorageService com a extensão do tipo REAL; devolve o DTO.
    return this.files.save({ buffer: file.buffer, originalName: file.originalname, ownerId: user.id });
  }

  @Get(':id')
  async download(@Param('id') id: string, @CurrentUser() user: { id: string }, @Res({ passthrough: true }) res: Response) {
    // getForRead responde NOT_FOUND tanto para "não existe" quanto para "não é seu".
    const file = await this.files.getForRead(id, user);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    return new StreamableFile(await this.files.read(file), {
      type: file.mimeType,
      length: file.size,
      disposition: `inline; filename*=UTF-8''${encodeURIComponent(file.originalName)}`,
    });
  }
}
