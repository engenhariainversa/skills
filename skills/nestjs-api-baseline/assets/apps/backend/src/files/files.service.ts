import { Injectable } from '@nestjs/common';
import type { File as FileRow } from '@repo/database';
import { AppError } from '../common/errors';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { EXTENSION_BY_MIME, kindOf, sniffMimeType, UPLOAD_KINDS } from './sniff';

export type FileDto = { id: string; originalName: string; mimeType: string; size: number; createdAt: Date };

@Injectable()
export class FilesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  async save(input: { buffer: Buffer; originalName: string; ownerId: string }): Promise<FileDto> {
    const mimeType = sniffMimeType(input.buffer);
    const kind = mimeType ? kindOf(mimeType) : null;
    if (!mimeType || !kind) throw new AppError('FILE_TYPE_UNSUPPORTED');
    // Segunda camada do limite: o multer cortou no maior teto; aqui vale o teto do tipo real.
    if (input.buffer.length > UPLOAD_KINDS[kind].maxBytes) throw new AppError('FILE_TOO_LARGE', { maxBytes: UPLOAD_KINDS[kind].maxBytes });
    const storageKey = await this.storage.save(kind, input.buffer, EXTENSION_BY_MIME[mimeType]!);
    const row = await this.prisma.file.create({
      data: {
        ownerId: input.ownerId,
        storageKey,
        mimeType,
        size: input.buffer.length,
        originalName: input.originalName.slice(0, 200),
      },
    });
    return { id: row.id, originalName: row.originalName, mimeType: row.mimeType, size: row.size, createdAt: row.createdAt };
  }

  /** Dono lê. Regras extras (quem mais pode ler) entram aqui. "Não é seu" responde igual a "não existe". */
  async getForRead(id: string, user: { id: string }): Promise<FileRow> {
    const file = await this.prisma.file.findUnique({ where: { id } });
    if (!file || file.ownerId !== user.id) throw new AppError('NOT_FOUND');
    return file;
  }

  read(file: FileRow): Promise<Buffer> {
    return this.storage.read(file.storageKey);
  }
}
