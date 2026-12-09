// apps/desktop/src/main/mediaProtocol.ts: media:// serve ao renderer só arquivos e pastas
// registrados, com Range (o <video> precisa para buscar). O renderer recebe URLs opacas
// (media://file/<id>, media://dir/<id>/<nome>), nunca caminhos do disco.
// Sem imports do Electron: Request/Response padrão, testado em Node.
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";

export const MEDIA_SCHEME = "media";

const TYPES: Record<string, string> = {
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".pdf": "application/pdf",
};

const idOf = (kind: string, p: string) => createHash("sha256").update(`${kind}:${path.resolve(p)}`).digest("hex").slice(0, 24);

export class MediaRegistry {
  private files = new Map<string, string>();
  private dirs = new Map<string, string>();

  /** Libera um arquivo e devolve a URL dele. O mesmo caminho dá sempre a mesma URL. */
  registerFile(file: string): string {
    const id = idOf("file", file);
    this.files.set(id, path.resolve(file));
    return `${MEDIA_SCHEME}://file/${id}`;
  }

  /** Libera os arquivos diretos de uma pasta (sem subpastas); devolve a URL base. */
  registerDir(dir: string): string {
    const id = idOf("dir", dir);
    this.dirs.set(id, path.resolve(dir));
    return `${MEDIA_SCHEME}://dir/${id}`;
  }

  clear(): void {
    this.files.clear();
    this.dirs.clear();
  }

  /** Caminho de uma URL media://, ou null fora da allowlist. */
  resolve(url: URL): string | null {
    const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
    if (url.host === "file" && parts.length === 1) return this.files.get(parts[0]) ?? null;
    if (url.host === "dir" && parts.length === 2) {
      const dir = this.dirs.get(parts[0]);
      const name = parts[1];
      // sem ../, sem ocultos, sem barra invertida (Windows)
      if (!dir || name !== path.basename(name) || name.startsWith(".") || name.includes("\\")) return null;
      return path.join(dir, name);
    }
    return null;
  }
}

type Range = { start: number; end: number };

/** bytes=a-b, bytes=a- ou bytes=-n. null = sem Range; "invalid" = 416. */
export function parseRange(header: string | null, size: number): Range | null | "invalid" {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === "" && m[2] === "")) return "invalid";
  let start: number;
  let end: number;
  if (m[1] === "") {
    const suffix = Number(m[2]);
    if (suffix === 0) return "invalid";
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (start >= size || start > end) return "invalid";
  return { start, end };
}

const text = (status: number, body: string) => new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8" } });

export function createMediaHandler(registry: MediaRegistry): (request: Request) => Promise<Response> {
  return async (request) => {
    if (request.method !== "GET" && request.method !== "HEAD") return text(405, "método não suportado");
    const file = registry.resolve(new URL(request.url));
    if (!file) return text(403, "fora da allowlist");

    const st = await stat(file).catch(() => null);
    if (!st?.isFile()) return text(404, "arquivo não encontrado");

    const size = st.size;
    const headers = new Headers({
      "Content-Type": TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream",
      "Accept-Ranges": "bytes",
      "Cache-Control": "no-cache",
    });
    const range = parseRange(request.headers.get("range"), size);
    if (range === "invalid") {
      headers.set("Content-Range", `bytes */${size}`);
      return new Response(null, { status: 416, headers });
    }
    const { start, end } = range ?? { start: 0, end: size - 1 };
    headers.set("Content-Length", String(size === 0 ? 0 : end - start + 1));
    if (range) headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
    const status = range ? 206 : 200;
    if (request.method === "HEAD" || size === 0) return new Response(null, { status, headers });

    const body = Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream<Uint8Array>;
    return new Response(body, { status, headers });
  };
}

/*
No index.ts:
  // antes do ready (top-level)
  protocol.registerSchemesAsPrivileged([
    { scheme: MEDIA_SCHEME, privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true } },
  ]);
  // depois do ready
  protocol.handle(MEDIA_SCHEME, createMediaHandler(registry));
  // e no CSP do renderer: media-src media:; img-src 'self' media: blob: data:
*/
