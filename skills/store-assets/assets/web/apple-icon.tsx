// apps/web/app/apple-icon.tsx: ícone da tela de início do iOS (180×180, PNG gerado no build).
// O iOS aplica a própria máscara: fundo cheio, sem cantos arredondados aqui.
import { ImageResponse } from 'next/og';
import { logoDataUri } from '@/lib/logo-svg';

export const size = { width: 180, height: 180 };
export const contentType = 'image/png';

export default function AppleIcon() {
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '<cor-da-marca>' }}>
        <img src={logoDataUri({ color: '#FFFFFF', size: 120 })} width={120} height={120} alt="" />
      </div>
    ),
    size,
  );
}
