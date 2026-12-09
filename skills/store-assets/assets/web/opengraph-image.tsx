// apps/web/app/opengraph-image.tsx: imagem de compartilhamento (1200×630). Uma por rota se precisar
// (app/<rota>/opengraph-image.tsx). Fonte local lida do disco: nada de baixar da rede no build.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ImageResponse } from 'next/og';
import { logoDataUri } from '@/lib/logo-svg';

export const alt = '<Nome do produto>: <frase curta>';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default async function OpengraphImage() {
  const font = await readFile(join(process.cwd(), 'assets/fonts/title-700.ttf')); // Satori: TTF/OTF, não woff2
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'center', padding: 80, gap: 32, background: '<cor-de-fundo>', color: '<cor-do-texto>' }}>
        <img src={logoDataUri({ color: '<cor-do-texto>', size: 96 })} width={96} height={96} alt="" />
        <div style={{ fontSize: 72, fontFamily: 'Title', lineHeight: 1.05, letterSpacing: -2 }}>{'<Frase da marca>'}</div>
      </div>
    ),
    { ...size, fonts: [{ name: 'Title', data: font, weight: 700, style: 'normal' }] },
  );
}
