import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { AppError } from '../common/errors';

export const IMAGE_MAX_BYTES = 15 * 1024 * 1024;
/** Larguras servidas, nunca ampliadas: 640 celular e card, 1024 corpo, 1600 capa. */
export const IMAGE_WIDTHS = [640, 1024, 1600] as const;
const ACCEPTED = new Set(['jpeg', 'png', 'webp']);
const DIR = 'images';

export type StoredImage = { key: string; width: number; height: number };

export const imageFile = (key: string, width: number, format: 'webp' | 'avif') => `${DIR}/${key}-${width}.${format}`;

/** Larguras gravadas para uma imagem cuja maior versão tem `width`. */
export function storedWidths(width: number): number[] {
  return [...IMAGE_WIDTHS.filter((w) => w < width), width];
}

/**
 * Valida pelos bytes (sharp com `failOn: 'error'` e teto de pixels contra bomba de descompressão),
 * endireita pela orientação EXIF e descarta o EXIF (GPS, câmera), grava as larguras fixas em
 * WebP e AVIF. A chave é hash(dono + bytes): a mesma foto mantém a URL, o arquivo nunca muda,
 * e o cache pode ser `immutable` de 1 ano. Dois donos nunca dividem arquivo que um deles apague.
 */
export async function storeImage(uploadsDir: string, ownerId: string, buffer: Buffer): Promise<StoredImage> {
  if (buffer.length === 0) throw new AppError('IMAGE_INVALID');
  if (buffer.length > IMAGE_MAX_BYTES) throw new AppError('FILE_TOO_LARGE', { maxBytes: IMAGE_MAX_BYTES });
  const key = createHash('sha256').update(ownerId).update('\0').update(buffer).digest('hex').slice(0, 32);
  const outputs: { file: string; data: Buffer }[] = [];
  let main = { width: 0, height: 0 };
  try {
    const source = sharp(buffer, { failOn: 'error', limitInputPixels: 80_000_000 });
    const meta = await source.metadata();
    if (!meta.format || !ACCEPTED.has(meta.format) || !meta.width || !meta.height) throw new AppError('IMAGE_INVALID');
    // `rotate()` sem argumento aplica a orientação EXIF; a saída do sharp não leva metadata.
    const upright = source.rotate();
    const turned = (meta.orientation ?? 1) >= 5;
    const original = turned ? { width: meta.height, height: meta.width } : { width: meta.width, height: meta.height };
    const largest = Math.min(original.width, Math.max(...IMAGE_WIDTHS));
    main = { width: largest, height: Math.round((original.height * largest) / original.width) };
    for (const width of storedWidths(largest)) {
      const resized = upright.clone().resize({ width });
      outputs.push({ file: imageFile(key, width, 'webp'), data: await resized.clone().webp({ quality: 80 }).toBuffer() });
      outputs.push({ file: imageFile(key, width, 'avif'), data: await resized.clone().avif({ quality: 52 }).toBuffer() });
    }
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError('IMAGE_INVALID');
  }
  await mkdir(join(uploadsDir, DIR), { recursive: true });
  await Promise.all(outputs.map((o) => writeFile(join(uploadsDir, o.file), o.data)));
  return { key, ...main };
}
