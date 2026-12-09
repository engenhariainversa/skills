# Pegadinhas das telas do painel

Leia antes de montar grade, tela com tempo real, troca de sessão ou exportação. Formato: sintoma → causa → regra.

## Layout

- **A página inteira ganha scroll horizontal com um nome longo** → `display: grid` sem `grid-template-columns`
  (`grid` sem `grid-cols-*`) cria uma trilha `auto` com `min-width: auto`; um texto em `nowrap` (`truncate`,
  `whitespace-nowrap`) empurra a trilha e a página → declare as colunas (`grid-cols-1`,
  `grid-cols-[minmax(0,1fr)_auto]`) e ponha `min-w-0` no filho que trunca. Teste com um nome longo sem espaços e
  confira, em várias larguras, que nada vaza:

  ```ts
  for (const width of [360, 768, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    const { sw, cw } = await page.evaluate(() => ({
      sw: document.documentElement.scrollWidth,
      cw: document.documentElement.clientWidth,
    }));
    expect(sw).toBeLessThanOrEqual(cw);
  }
  ```

- **`scrollLeft` aplicado e a lista para antes do fim** → o scroll foi setado antes do re-render, ainda com a
  largura antiga, e o navegador limita ao máximo antigo → scroll que depende de mudança de tamanho vai no
  `useLayoutEffect`, depois do DOM novo e antes da pintura.

## Dados e sessão

- **Depois do login, a tela mostra dados de antes (ou de outra pessoa)** → o cache do Apollo guardou o que foi
  lido com a sessão anterior, e nada o invalida → depois de trocar a sessão (login, logout, trocar de conta),
  `await client.clearStore()` e reler (`refetchQueries`) ou sair da página com `router.replace`. Use
  `clearStore`, não `resetStore`: este refaz as queries ativas ainda com o estado velho da tela. O WebSocket também
  cai e reabre (`graphql-subscriptions.md` da skill `monorepo-setup`).
- **Um evento em tempo real some da lista logo depois de chegar** → a resposta da consulta inicial chegou depois
  do evento e substituiu o mapa inteiro → estado carregado por consulta e atualizado por eventos é **mesclado**,
  por id, com o evento vencendo (ou o de `updatedAt` maior). Nunca `setItems(resposta)` sobre um estado que já
  recebeu eventos.
- **O efeito de boot roda de novo a cada troca de rota** (React Router 7) → `useNavigate()` muda de identidade
  quando a rota muda; com `navigate` nas dependências, o efeito dispara outra vez → guarde em ref
  (`const nav = useRef(navigate); nav.current = navigate;`) e deixe fora das deps.

## Navegador

- **Prévia de imagem local (upload, recorte) não aparece, sem erro de rede** → a CSP tem `img-src` sem `blob:`;
  o navegador só diz que não decodificou → `img-src 'self' blob: data:` (e o host do CDN). Recurso local novo
  (`blob:`, `data:`, worker): confira a diretiva da CSP antes de depurar o componente.

## Utilitário

- **CSV que o Excel em pt-BR abre certo**: separador `;`, BOM UTF-8 (`﻿`) no início, linhas com `\r\n`,
  decimal com vírgula (centavos `123456` → `1234,56`), campos com `;`, `"` ou quebra de linha entre aspas
  (aspas internas dobradas).
