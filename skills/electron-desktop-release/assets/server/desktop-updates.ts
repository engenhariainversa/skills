// apps/web/src/server/desktop-updates.ts: página /download, links estáveis e feed do
// auto-update. O publish.sh grava cada versão em <pasta>/<versão>/ com um release.json e
// troca o symlink <pasta>/latest de uma vez. O web monta a pasta só para leitura
// (DESKTOP_FILES_DIR) e redireciona para /desktop/files/<versão>/<arquivo>, que o nginx de
// arquivos serve do disco (range, cache e Content-Disposition ficam com ele).
import { readFile } from "node:fs/promises";
import path from "node:path";

export const DESKTOP_FILES_PATH = "/desktop/files";
// latest.yml, latest-mac.yml, latest-linux.yml, *.zip, *.dmg, *.exe, *.AppImage, *.deb, *.blockmap
const FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*\.(yml|zip|dmg|exe|AppImage|deb|blockmap)$/;
const VERSION_RE = /^\d+\.\d+\.\d+$/;

// Os mesmos nomes do electron-builder.config.cjs e do publish.sh
const INSTALLERS = {
  mac: /^<app>-.+-mac-arm64\.dmg$/,
  windows: /^<app>-.+-win-x64-setup\.exe$/,
  linux: /^<app>-.+-linux-x86_64\.AppImage$/,
  deb: /^<app>-.+-linux-amd64\.deb$/,
} as const;

export type DesktopPlatform = keyof typeof INSTALLERS;
export type FilesDeps = { dir: string | undefined; baseUrl: string };
export type Answer = { status: 302; location: string } | { status: 404; message: string };
export type DesktopDownloads =
  | { status: "ok"; version: string; publishedAt: string | null; files: Record<DesktopPlatform, string | null> }
  | { status: "unconfigured" | "none" };

type Release = { version: string; publishedAt: string | null; files: string[] };

export function defaultFilesDeps(): FilesDeps {
  // APP_URL: a origem pública (atrás do proxy, req.url é a interna)
  return { dir: process.env.DESKTOP_FILES_DIR || undefined, baseUrl: process.env.APP_URL ?? "https://<dominio>" };
}

// release.json da versão atual; null se não há versão publicada ou o arquivo está estranho
async function latestRelease(dir: string): Promise<Release | null> {
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(path.join(dir, "latest", "release.json"), "utf8"));
  } catch {
    return null;
  }
  const r = raw as Partial<Release>;
  if (typeof r.version !== "string" || !VERSION_RE.test(r.version) || !Array.isArray(r.files)) return null;
  return {
    version: r.version,
    publishedAt: typeof r.publishedAt === "string" ? r.publishedAt : null,
    files: r.files.filter((f): f is string => typeof f === "string" && FILE_RE.test(f)),
  };
}

const fileUrl = (deps: FilesDeps, version: string, file: string) => `${deps.baseUrl}${DESKTOP_FILES_PATH}/${version}/${file}`;

/** Para a página /download (sem versão publicada: "Em breve"). */
export async function latestDesktopDownloads(deps: FilesDeps = defaultFilesDeps()): Promise<DesktopDownloads> {
  if (!deps.dir) return { status: "unconfigured" };
  const release = await latestRelease(deps.dir);
  if (!release) return { status: "none" };
  const find = (re: RegExp) => release.files.find((f) => re.test(f)) ?? null;
  return {
    status: "ok",
    version: release.version,
    publishedAt: release.publishedAt,
    files: { mac: find(INSTALLERS.mac), windows: find(INSTALLERS.windows), linux: find(INSTALLERS.linux), deb: find(INSTALLERS.deb) },
  };
}

/** GET /api/desktop/updates/<arquivo>: feed do electron-updater (provider generic). */
export async function resolveUpdateFile(file: string, deps: FilesDeps = defaultFilesDeps()): Promise<Answer> {
  if (!FILE_RE.test(file)) return { status: 404, message: "Arquivo de atualização inválido." };
  if (!deps.dir) return { status: 404, message: "Atualizações do desktop não configuradas neste servidor." };
  const release = await latestRelease(deps.dir);
  if (!release?.files.includes(file)) return { status: 404, message: "Arquivo não está na última versão." };
  return { status: 302, location: fileUrl(deps, release.version, file) };
}

/** GET /api/desktop/download/<mac|windows|deb|linux>: link estável para o instalador atual. */
export async function resolveDesktopDownload(platform: string, deps: FilesDeps = defaultFilesDeps()): Promise<Answer> {
  if (!Object.hasOwn(INSTALLERS, platform)) return { status: 404, message: "Plataforma inválida." };
  const d = await latestDesktopDownloads(deps);
  const file = d.status === "ok" ? d.files[platform as DesktopPlatform] : null;
  if (d.status !== "ok" || !file) return { status: 404, message: "Ainda não há instalador para esta plataforma." };
  return { status: 302, location: fileUrl(deps, d.version, file) };
}

/*
Route handler do Next (apps/web/src/app/api/desktop/updates/[file]/route.ts); o de
download/[platform] é igual com resolveDesktopDownload:

  import { NextResponse } from "next/server";
  export const dynamic = "force-dynamic";
  export async function GET(_req: Request, { params }: { params: Promise<{ file: string }> }) {
    const r = await resolveUpdateFile((await params).file);
    // no-store: o 302 muda a cada versão; quem guarda para sempre é o arquivo com versão no caminho
    if (r.status === 302) return NextResponse.redirect(r.location, { status: 302, headers: { "Cache-Control": "no-store" } });
    return NextResponse.json({ error: { code: "not_found", message: r.message } }, { status: 404 });
  }

No compose do web: volumes: ["${DESKTOP_FILES_HOST_DIR}:/desktop:ro"], environment: DESKTOP_FILES_DIR=/desktop.
O deploy faz mkdir -p da pasta antes do compose up, para ela não nascer com dono root.
*/
