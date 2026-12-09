// Molduras de marketing em HTML, renderizadas pelo Playwright no tamanho EXATO da loja (1 px CSS = 1 px).
// Cores e fontes vêm de BRAND.frame (config.mjs); fontes e logo entram como data URL, sem rede.

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** `*trecho*` → cor de destaque (a única cor forte da moldura). */
const highlight = (s, accent) => esc(s).replace(/\*(.+?)\*/g, `<span style="color:${accent}">$1</span>`);

function base(frame, assets, width, height, body, css = '') {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><style>
@font-face { font-family: '${frame.fontBody.family}'; src: url(${assets.fontBody}) format('woff2'); font-weight: ${frame.fontBody.weight}; }
@font-face { font-family: '${frame.fontTitle.family}'; src: url(${assets.fontTitle}) format('woff2'); font-weight: ${frame.fontTitle.weight}; }
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { width: ${width}px; height: ${height}px; overflow: hidden; background: ${frame.background}; }
body { position: relative; font-family: '${frame.fontBody.family}', sans-serif; color: ${frame.text}; -webkit-font-smoothing: antialiased; }
.title { font-family: '${frame.fontTitle.family}', sans-serif; font-weight: 700; letter-spacing: -0.03em; line-height: 1.04; text-wrap: balance; }
p { text-wrap: balance; }
.phone { position: absolute; background: ${frame.phone}; box-shadow: 0 0 0 2px ${frame.phoneEdge}; }
.screen { position: absolute; overflow: hidden; background: ${frame.background}; display: flex; flex-direction: column; }
.screen img { display: block; width: 100%; }
.status { display: flex; align-items: center; justify-content: space-between; font-weight: 600; flex: none; }
${css}
</style></head><body>${body}</body></html>`;
}

/** Barra de status desenhada (o app na web não tem): 9:41, sinal, Wi-Fi e bateria. */
function statusBar(frame, h, w) {
  const icon = h * 0.3;
  return `<div class="status" style="height:${h}px;padding:${h * 0.18}px ${w * 0.085}px 0;font-size:${h * 0.32}px">
<span>9:41</span>
<svg height="${icon}" viewBox="0 0 68 16" fill="${frame.text}">
<rect x="0" y="10" width="3.4" height="5" rx="1"/><rect x="5" y="7" width="3.4" height="8" rx="1"/><rect x="10" y="4" width="3.4" height="11" rx="1"/><rect x="15" y="1" width="3.4" height="14" rx="1"/>
<path d="M33 4.5a12 12 0 0 1 8.5 3.5l-1.6 1.6a9.7 9.7 0 0 0-13.8 0L24.5 8A12 12 0 0 1 33 4.5zm0 4.3a7.7 7.7 0 0 1 5.4 2.2l-1.6 1.6a5.4 5.4 0 0 0-7.6 0l-1.6-1.6A7.7 7.7 0 0 1 33 8.8zm0 4.3a3.4 3.4 0 0 1 2.4 1L33 16.5l-2.4-2.4a3.4 3.4 0 0 1 2.4-1z"/>
<rect x="45.5" y="2.5" width="19" height="11" rx="3" fill="none" stroke="${frame.text}" stroke-opacity="0.5"/><rect x="47.5" y="4.5" width="13" height="7" rx="1.5"/>
</svg></div>`;
}

/** Telefone com a captura, em `left/top` com largura `w` (altura segue a proporção da tela). */
function phoneHtml({ frame, shot, phone, left, top, w }) {
  const bezel = w * 0.028;
  const sw = w - 2 * bezel;
  const sh = sw * (phone.height / phone.width);
  const status = sw * (phone.statusBar / phone.width);
  return `<div class="phone" style="left:${left}px;top:${top}px;width:${w}px;height:${sh + 2 * bezel}px;border-radius:${w * 0.14}px">
<div class="screen" style="left:${bezel}px;top:${bezel}px;width:${sw}px;height:${sh}px;border-radius:${w * 0.115}px">
${statusBar(frame, status, sw)}<img src="${shot}"></div></div>`;
}

/** Captura com moldura: logo, título com destaque, subtítulo e o telefone saindo pela borda de baixo. */
export function frameHtml({ frame, assets, size, screen, shot, phone }) {
  const { width: W, height: H } = size;
  const pad = W * 0.08;
  // Em telas mais largas (Android 16:9) o telefone muda de escala para mostrar a mesma parte do app.
  const tall = H / W > 2;
  const phoneW = W * (tall ? 0.8 : 0.66);
  const phoneTop = H * (tall ? 0.3 : 0.335);
  const body = `
<div style="position:absolute;left:${pad}px;right:${pad}px;top:${H * 0.055}px;text-align:center">
  <img src="${assets.logo}" style="height:${W * 0.05}px">
  <h1 class="title" style="font-size:${W * 0.082}px;margin-top:${H * 0.03}px">${highlight(screen.title, frame.accent)}</h1>
  <p style="font-size:${W * 0.036}px;line-height:1.35;color:${frame.muted};margin-top:${H * 0.016}px">${esc(screen.subtitle)}</p>
</div>
${phoneHtml({ frame, shot, phone, left: (W - phoneW) / 2, top: phoneTop, w: phoneW })}`;
  return base(frame, assets, W, H, body);
}

/** Feature graphic do Google Play (1024×500): logo e frase à esquerda, telefone à direita. */
export function featureGraphicHtml({ frame, assets, feature, shot, phone }) {
  const body = `
<div style="position:absolute;left:64px;top:0;bottom:0;width:520px;display:flex;flex-direction:column;justify-content:center;gap:26px">
  <img src="${assets.logo}" style="height:52px;align-self:flex-start">
  <h1 class="title" style="font-size:50px">${highlight(feature.title, frame.accent)}</h1>
  <p style="font-size:21px;line-height:1.4;color:${frame.muted}">${esc(feature.subtitle)}</p>
</div>
${phoneHtml({ frame, shot, phone, left: 660, top: 52, w: 290 })}`;
  return base(frame, assets, 1024, 500, body);
}
