// O símbolo da marca como string SVG, para next/og (Satori aceita <img src="data:image/svg+xml...">).
// Mantenha o desenho igual ao packages/brand/assets/symbol.svg (ou importe de lá com ?raw / readFile).
// Copie para apps/web/lib/logo-svg.ts.
const SYMBOL_PATHS = '<path d="<desenho do símbolo>" />';

export function logoDataUri({ color = '#FFFFFF', size = 128 }: { color?: string; size?: number } = {}) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000" width="${size}" height="${size}" fill="${color}">${SYMBOL_PATHS}</svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
}
