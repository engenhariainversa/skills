# Analytics com consentimento (LGPD)

Arquivos: `assets/analytics/{analytics-config.ts,analytics.ts,analytics-consent.tsx,cookie-preferences.tsx}` (vão para `packages/ui/src/`, usados pela landing e pelos painéis), `assets/lib/anonymize-path.ts` (no app), `assets/test/anonymize-path.test.ts`.

Dois caminhos. Escolha um por site.

| | SDK de terceiro (GA4) com aviso | Script próprio sem cookie |
|---|---|---|
| Quando | precisa dos relatórios do GA, funis, integração com anúncios | quer contagem de páginas, leitura e origem, sem aviso |
| Cookie | sim (`_ga*`): só depois do "Aceitar" | nenhum |
| Aviso | obrigatório | dispensável (sem dado pessoal, sem armazenamento no aparelho) |
| Custo | SDK de dezenas de KB, só para quem aceita | < 2 KB gzip, para todos |

## SDK de terceiro, só depois de aceitar

Regras, todas implementadas nos assets:

1. **Nada antes do "Aceitar".** O SDK entra por `import("firebase/app")`/`import("firebase/analytics")` dentro de `startAnalytics()`. Quem recusa ou ignora o aviso não baixa o SDK, e o bundle inicial não muda. `import` estático do SDK em qualquer arquivo do caminho do layout quebra isso: confira no relatório do build.
2. **Sem env, sem aviso.** `analyticsConfigFromEnv()` devolve `null` sem `apiKey`, `appId` ou `measurementId`; aí o aviso e o link "Cookies" nem renderizam. Dev, CI e painel sem analytics ficam limpos. As `NEXT_PUBLIC_*` entram no build (build args no Dockerfile); cada `process.env.X` precisa estar escrito por extenso para o Next substituir.
3. **A escolha fica no navegador** (`localStorage`, mesma chave na landing e nos painéis do mesmo domínio). O aviso renderiza só depois de montar: posição fixa, sem deslocar layout, sem pesar na primeira pintura. "Recusar" e "Aceitar" com o mesmo peso visual.
4. **"Cookies" no rodapé reabre o aviso** (evento da janela). O botão mora em arquivo separado do aviso: o rodapé não puxa o SDK.
5. **Recusar depois de aceitar apaga.** `stopAnalytics()` desliga a coleta e apaga `_ga` e `_ga_*` em todo domínio possível (host, `.host`, domínio pai de 2 e 3 níveis).
6. **page_view manual.** `send_page_view: false` e um `trackPageView` a cada mudança de `usePathname()`. O App Router navega sem recarregar. No GA4, desligue "mudanças de página com base em eventos do histórico" na medição otimizada, senão conta em dobro.
7. **Caminho anonimizado.** O `page_view` leva `anonymizePath(pathname)`: query e âncora saem sempre (convite, confirmação e reset levam token nelas), ids viram `:id` por regra explícita e por rede de segurança (uuid, cuid, número, token longo). Slug público fica. Rota dinâmica nova entra nas regras e no teste.
8. **Nunca dado pessoal em evento.** Propriedade de usuário, se houver, é o papel (`user_role=ADMIN,MEMBER`), nunca id, nome ou e-mail.

No layout:

```tsx
<body>
  {children}
  <AnalyticsConsent privacyHref="/privacidade" pagePath={anonymizePath} labels={t.raw("consent")} />
</body>
```

Com i18n, passe os textos por `labels` a partir do catálogo; o pacote não fixa idioma.

Outro SDK (PostHog, Plausible com cookie, Mixpanel): mesma forma. `import()` no `start`, desligar e apagar os cookies dele no `stop`, page_view manual.

## Política de privacidade e tabela de cookies

A página de privacidade lista cada cookie (nome, finalidade, validade) e cada terceiro que recebe dados. Terceiro novo no código atualiza a tabela e a política no mesmo PR. Achar pixels esquecidos: `grep -rn "gtag\|fbq\|_ga\|pixel" apps/`.

## Alternativa: script próprio sem cookie

Um pacote `packages/analytics` com:

- `standalone.ts`: lê `data-key`/`data-endpoint` do próprio `<script>`, envia eventos por `navigator.sendBeacon` (cai em `fetch` com `keepalive`). Nada no `localStorage`, nada de cookie, nenhum id que sobreviva à página. Ignora `navigator.webdriver` (testes e crawlers).
- Coleta no backend (`POST /collect`): visitante = hash diário de (salt do dia + IP + user agent + site). O salt roda todo dia e o IP não passa do `collect`. Aceita só da origem do site cadastrado. Rate limit por visitante e site.
- `bundle-size.test.ts` (assets): empacota o script com esbuild (`minify`, `iife`) e reprova acima de 2 KB gzip. Dependência nova que estoura o orçamento cai no CI, não em produção.
- Endpoint no próprio domínio (`/stats/collect` proxiado) passa pelos bloqueadores que barram domínio de terceiro.

Sem cookie e sem dado pessoal, o aviso não é necessário; ainda assim descreva a medição na política de privacidade.
