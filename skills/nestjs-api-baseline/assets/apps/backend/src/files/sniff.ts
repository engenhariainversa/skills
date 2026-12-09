/**
 * Tipos aceitos no upload, limite de cada um e detecção do tipo REAL pelos primeiros bytes.
 * O `Content-Type` da parte multipart é o que o cliente disse: serve só para recusar cedo.
 * O que fica gravado (e volta no GET) é o que `sniffMimeType` achou.
 *
 * `MAX_UPLOAD_BYTES` = `client_max_body_size` do nginx da API. Mudou um, mude o outro.
 */
export const MB = 1024 * 1024;

export const UPLOAD_KINDS = {
  image: { maxBytes: 10 * MB, mimeTypes: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'] },
  pdf: { maxBytes: 25 * MB, mimeTypes: ['application/pdf'] },
} as const;
export type UploadKind = keyof typeof UPLOAD_KINDS;

export const MAX_UPLOAD_BYTES = Math.max(...Object.values(UPLOAD_KINDS).map((k) => k.maxBytes));

export const EXTENSION_BY_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'application/pdf': 'pdf',
};

export function normalizeMime(mime: string | undefined): string {
  return (mime ?? '').split(';')[0]!.trim().toLowerCase();
}

export function kindOf(mime: string | undefined): UploadKind | null {
  const normalized = normalizeMime(mime);
  for (const [kind, spec] of Object.entries(UPLOAD_KINDS) as [UploadKind, (typeof UPLOAD_KINDS)[UploadKind]][]) {
    if ((spec.mimeTypes as readonly string[]).includes(normalized)) return kind;
  }
  return null;
}

/** Tipo real pelos magic bytes, ou null quando não é nenhum dos aceitos. */
export function sniffMimeType(buffer: Buffer): string | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buffer.length >= 6) {
    const head = buffer.subarray(0, 6).toString('latin1');
    if (head === 'GIF87a' || head === 'GIF89a') return 'image/gif';
  }
  if (buffer.length >= 12 && buffer.subarray(0, 4).toString('latin1') === 'RIFF' && buffer.subarray(8, 12).toString('latin1') === 'WEBP') {
    return 'image/webp';
  }
  if (buffer.length >= 5 && buffer.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  return null;
}
