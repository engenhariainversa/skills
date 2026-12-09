'use client';

// Página "Assets das lojas": prévia, download por arquivo e .zip. Os arquivos são gerados por
// `node apps/mobile/scripts/store-assets/generate.mjs` em public/store-assets e listados no manifest.json.
// Dentro do shell do admin, registre o título e as ações na PageBar (skill spa-app-shell) em vez do <h1> local.
import { zipSync } from 'fflate';
import { useEffect, useState } from 'react';
import { Button } from '@repo/ui/button';

const BASE = '/store-assets';
const APPICONSET = 'ios/AppIcon.appiconset';

type Item = { file: string; group: string; label: string; width: number; height: number; bytes: number };
type Size = { key: string; label: string; width: number; height: number; store: string };
type Manifest = { generatedAt: string; sizes: Size[]; items: Item[] };

const dateTime = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
const kb = (bytes: number) => `${Math.round(bytes / 1024).toLocaleString('pt-BR')} KB`;
const fileName = (file: string) => file.split('/').at(-1) ?? file;

async function fetchBytes(file: string) {
  const res = await fetch(`${BASE}/${file}`);
  if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

/** Monta o .zip no navegador. PNG já é comprimido: level 0 só empacota. */
async function saveZip(entries: [string, string][], name: string) {
  const files = Object.fromEntries(await Promise.all(entries.map(async ([zipPath, file]) => [zipPath, await fetchBytes(file)] as const)));
  const url = URL.createObjectURL(new Blob([zipSync(files, { level: 0 }) as BlobPart], { type: 'application/zip' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function StoreAssets() {
  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    fetch(`${BASE}/manifest.json`, { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then(setManifest)
      .catch((err: Error) => setError(`Sem manifest.json: ${err.message}. Rode o gerador.`));
  }, []);

  async function zip(key: string, entries: [string, string][], name: string) {
    setBusy(key);
    try {
      await saveZip(entries, name);
    } catch (err) {
      setError(`Não foi possível montar o .zip: ${(err as Error).message}`);
    } finally {
      setBusy(null);
    }
  }

  if (error) return <p role="alert" className="text-sm text-destructive">{error}</p>;
  if (!manifest) return <p className="text-sm text-muted-foreground">Carregando…</p>;

  const byGroup = (g: string) => manifest.items.filter((it) => it.group === g);
  const covers = byGroup('covers');
  const iosIcons = byGroup('ios-icons');
  const total = manifest.items.reduce((n, it) => n + it.bytes, 0);
  const groups = [
    ...manifest.sizes.map((s) => ({ key: s.key, title: `${s.label} · ${s.width}×${s.height}`, hint: s.store })),
    { key: 'covers', title: 'Capas e ícones', hint: 'Feature graphic do Google Play e ícones de loja' },
    { key: 'ios-icons', title: 'Ícones iOS', hint: 'AppIcon.appiconset com Contents.json. Quadrado, opaco, sRGB: o iOS aplica os cantos.' },
  ];

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          Capturas com moldura da marca, capas e ícones. Gerados em {dateTime.format(new Date(manifest.generatedAt))}.
        </p>
        <Button
          disabled={!!busy}
          onClick={() => void zip('all', [...manifest.items.map((it) => [it.file, it.file] as [string, string]), [`${APPICONSET}/Contents.json`, `${APPICONSET}/Contents.json`]], 'assets-das-lojas.zip')}
        >
          {busy === 'all' ? 'Montando o .zip…' : `Baixar tudo (.zip, ${kb(total)})`}
        </Button>
      </div>

      {groups.map((g) => {
        const items = byGroup(g.key);
        if (!items.length) return null;
        const isSize = manifest.sizes.some((s) => s.key === g.key);
        return (
          <section key={g.key} className="space-y-3">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold">{g.title}</h2>
                <p className="text-sm text-muted-foreground">{g.hint}</p>
              </div>
              {isSize ? (
                // O pacote de um envio: as 5 capturas deste tamanho + as capas.
                <Button
                  variant="outline"
                  disabled={!!busy}
                  onClick={() => void zip(g.key, [...items, ...covers].map((it) => [fileName(it.file), it.file]), `${g.key}-capturas-e-capas.zip`)}
                >
                  {busy === g.key ? 'Montando o .zip…' : 'Capturas + capas (.zip)'}
                </Button>
              ) : null}
              {g.key === 'ios-icons' ? (
                <Button
                  variant="outline"
                  disabled={!!busy}
                  onClick={() => void zip('appiconset', [...iosIcons.map((it) => it.file), `${APPICONSET}/Contents.json`].map((f) => [`AppIcon.appiconset/${fileName(f)}`, f]), 'AppIcon.appiconset.zip')}
                >
                  {busy === 'appiconset' ? 'Montando o .zip…' : 'AppIcon.appiconset (.zip)'}
                </Button>
              ) : null}
            </div>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
              {items.map((it) => (
                <figure key={it.file} className={`flex flex-col gap-3 rounded-lg border border-border p-3 ${it.width > it.height ? 'col-span-2' : ''}`}>
                  <a href={`${BASE}/${it.file}`} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-md border border-border bg-muted">
                    {/* eslint-disable-next-line @next/next/no-img-element -- prévia do arquivo exato que vai para a loja */}
                    <img
                      src={`${BASE}/${it.file}`}
                      alt={it.label}
                      loading="lazy"
                      className={g.key === 'ios-icons' ? 'mx-auto my-4' : 'h-auto w-full'}
                      width={g.key === 'ios-icons' ? Math.min(it.width, 128) : undefined}
                    />
                  </a>
                  <figcaption className="text-sm">
                    <span className="block font-medium">{it.label}</span>
                    <span className="text-muted-foreground">{it.width}×{it.height} · {kb(it.bytes)}</span>
                  </figcaption>
                  <a href={`${BASE}/${it.file}`} download={isSize ? `${g.key}-${fileName(it.file)}` : fileName(it.file)} className="mt-auto text-sm font-medium underline">
                    Baixar
                  </a>
                </figure>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
