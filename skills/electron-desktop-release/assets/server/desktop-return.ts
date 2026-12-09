// Fim do OAuth do desktop no navegador do sistema. Redirecionar (302/307) direto para <app>://
// deixa a aba sem documento: a navegação sai para o app e o navegador não recebe página.
// O fluxo termina nesta página, que abre o app por JavaScript uma vez só.
//
// O código de uso único só existe no corpo desta resposta (nunca numa URL que passe pelo
// servidor, então não vai para log de acesso): sem cache, sem referrer, sem recurso externo.
import { randomBytes } from "node:crypto";

// Para onde a página move a URL (history.replaceState): recarregar a aba cai numa rota
// sem código (GET que só devolve desktopReturnPage({ title: "Pode fechar esta aba", … })).
export const DESKTOP_DONE_PATH = "/api/desktop/done";

const escapeHtml = (t: string) =>
  t.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

// A troca de foco é o único sinal de que o app abriu. O botão só aparece se o navegador
// continua em foco ou recebe o foco de volta. Um disparo só sem clique: o Chrome recusa o
// segundo. Fechar espera o foco sair, para não derrubar o pedido de permissão do navegador.
const autoOpenScript = `(function () {
  var link = document.getElementById("abrir");
  var fallback = document.getElementById("alternativa");
  fallback.hidden = true;
  function show() { fallback.hidden = false; }
  history.replaceState(null, "", "${DESKTOP_DONE_PATH}");
  window.addEventListener("load", function () {
    setTimeout(function () {
      window.addEventListener("focus", show);
      location.href = link.href;
      setTimeout(function () { if (document.hasFocus()) show(); }, 2500);
      setTimeout(function () { if (!document.hasFocus()) window.close(); }, 10000);
    }, 150);
  });
})();`;

const styles = `:root{color-scheme:light dark}body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:16px;font:16px/1.5 system-ui,sans-serif}
main{max-width:400px;width:100%;padding:32px;border:1px solid #8884;border-radius:16px}h1{margin:0 0 8px;font-size:24px}h1.erro{color:#d33}
p{margin:0;opacity:.8}#alternativa{margin-top:24px}#alternativa[hidden]{display:none}
a{display:block;padding:10px 16px;border-radius:10px;background:#2563eb;color:#fff;font-weight:600;text-align:center;text-decoration:none}`;

type Page = {
  title: string;
  message: string;
  error?: boolean;
  /** Destino do botão "Abrir o <App>"; sem ele, a página só informa. */
  deepLink?: string;
  /** false: o botão fica visível e nada abre sozinho. */
  autoOpen?: boolean;
};

export function desktopReturnPage({ title, message, error = false, deepLink, autoOpen = true }: Page): Response {
  const nonce = randomBytes(16).toString("base64");
  const script = deepLink && autoOpen ? `<script nonce="${nonce}">${autoOpenScript}</script>` : "";
  const button = deepLink
    ? `<div id="alternativa"><p>${error ? "Volte para o app para tentar de novo." : "O app não abriu?"}</p><a id="abrir" href="${escapeHtml(deepLink)}">Abrir o &lt;App&gt;</a></div>`
    : "";
  const html = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)}</title>
<style nonce="${nonce}">${styles}</style>
</head>
<body>
<main>
<h1${error ? ' class="erro"' : ""}>${escapeHtml(title)}</h1>
<p>${escapeHtml(message)}</p>
${button}
</main>
${script}
</body>
</html>`;
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex",
      "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    },
  });
}
