import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { Injectable } from '@nestjs/common';

/**
 * Arquivos em disco sob `UPLOADS_DIR` (volume nomeado no compose). A chave é relativa
 * (`<pasta>/<uuid>.<ext>`) e é o que vai para o banco: trocar por S3/R2 é reimplementar
 * save/read/remove mantendo a chave. Nome do arquivo do usuário nunca entra no caminho.
 */
@Injectable()
export class StorageService {
  private readonly root = resolve(process.env.UPLOADS_DIR ?? 'uploads');

  async save(folder: string, buffer: Buffer, extension: string): Promise<string> {
    if (!/^[a-z0-9-]+$/.test(folder) || !/^[a-z0-9]+$/.test(extension)) throw new Error('Pasta ou extensão inválida');
    const key = `${folder}/${randomUUID()}.${extension}`;
    const path = this.pathOf(key);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, buffer, { flag: 'wx' });
    return key;
  }

  read(key: string): Promise<Buffer> {
    return readFile(this.pathOf(key));
  }

  async remove(key: string): Promise<void> {
    await rm(this.pathOf(key), { force: true });
  }

  /**
   * Proteção contra path traversal: o caminho resolvido tem que ficar DENTRO da raiz.
   * `root + sep`, não só `root`: com `startsWith(root)`, `../uploads2/x` passaria.
   */
  private pathOf(key: string): string {
    const path = resolve(this.root, key);
    if (!path.startsWith(this.root + sep)) throw new Error('Chave de storage inválida');
    return path;
  }
}
