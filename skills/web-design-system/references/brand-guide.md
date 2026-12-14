# Modelo de `docs/brand.md`

Copie para `docs/brand.md` do projeto e preencha. É o documento que qualquer pessoa (ou agente) lê antes de criar tela: diz o que a marca é, quais tokens existem e as regras que o teste não pega. Curto e concreto; exemplo vale mais que adjetivo.

---

```markdown
# Marca <Nome do App>

Os tokens vivem em `packages/brand/src/tokens.ts` (fonte única). `theme.css` é gerado; o mobile lê o
mesmo arquivo pelo preset do NativeWind. Catálogo: `/dev/components` (fora de produção).

## 1. Conceito

<Uma frase do que o produto é para quem usa.> Três palavras que guiam qualquer decisão visual:
**<palavra>, <palavra>, <palavra>**. Uma linha explicando cada uma em termos de interface
(ex.: "Direto: um botão primário por tela, pouca ornamentação").

## 2. Logo

| Arquivo | Uso |
|---|---|
| `logo.svg` | completo, fundo claro |
| `logo-on-dark.svg` | completo, fundo escuro |
| `symbol.svg` | só o símbolo: ícone de app, favicon, avatar |
| `logo-mono.svg` | uma cor (`currentColor`): rodapé, impressos |

- Respiro mínimo, tamanho mínimo em px, o que nunca fazer (esticar, sombra, gradiente, trocar a cor).
- Wordmark convertido em paths: não depende da fonte instalada.
- Logo e ícones de loja são gerados a partir do SVG por script (skill `store-assets`); não edite PNG à mão.

## 3. Cores

Tabela dos tokens semânticos (os de `tokens.ts`), com valor claro, valor escuro e para quê:

| Token | Claro | Escuro | Para quê |
|---|---|---|---|
| `bg` | | | fundo da página |
| `surface` | | | cards, painéis, inputs |
| `primary` / `on-primary` | | | preenchimento do botão primário e o texto sobre ele |
| `primary-ink` | | | a cor da marca como texto (links, ícone ativo) |
| `danger` / `danger-soft` | | | erro e ação destrutiva, e nada mais |
| ... | | | |

### Regras de cor

1. Tela usa token semântico, nunca paleta crua. O teste `no-loose-colors` reprova hex/rgb/oklch e
   `bg-blue-500` fora do `packages/brand`.
2. **Cor de destaque só em ação** (botão primário, link, item ativo, foco). Não em ícone decorativo,
   título ou fundo de seção.
3. **Vermelho só para erro e destruição.** Não para "promoção", "novo", "urgente".
4. **Um primário por tela.** O resto é `outline` ou `ghost`.
5. **Estado = cor + ícone ou texto.** "Pago ✓", "Vence em 3 dias". Nunca só uma bolinha colorida.
6. Gráficos: série principal em `primary-ink`, segunda em `info`, grade em `border`, rótulo em `text-muted`.
7. Escuro é o padrão de todo app (web, painel, `m.`, mobile): quem nunca escolheu vê escuro. Todo app oferece
   escuro, claro e sistema, nessa ordem. Exceção (app que nasce claro) fica escrita aqui, com o motivo.

### Contraste conferido (WCAG AA)

Cole a saída de `pnpm --filter @repo/brand contrast`. Texto ≥ 4,5:1, não-texto (borda de input,
anel de foco) ≥ 3:1, nos dois temas. Limite conhecido e como foi contornado (ex.: preenchimento
claro demais leva borda escura no tema claro).

## 4. Tipografia

| Papel | Fonte | Pesos | Onde |
|---|---|---|---|
| Título | <família> (licença) | 500, 700 | `h1`-`h3`, números grandes |
| Texto | <família> (licença) | 400-600 | todo o resto |
| Mono | pilha do sistema | 400 | códigos, IDs |

- Web: `next/font/local` em `@repo/ui/fonts` (woff2 no repo, subconjunto latino). Mobile: `expo-font`
  com o mesmo arquivo.
- Escala (tamanho/entrelinha): 12/16 · 14/20 · 16/24 · 18/28 · 20/28 · 24/32 · 30/36.
- Números em tabela: `tabular-nums`. Caixa alta só em rótulo curto.

## 5. Forma

Raios (`sm` chip, `md` input, `lg` botão, `xl` card/modal). **Sem sombra**: profundidade vem de borda
fina (`border`) e de `surface-raised`. Espaçamento base 4. Alvo de toque mínimo 44 px. Ícones lucide,
traço 1,75, `currentColor`. Movimento de 150 a 250 ms, e nenhum com `prefers-reduced-motion`.

## 6. Tom de voz

Trate por "você". Botão = verbo + objeto ("Criar cobrança", nunca "OK"/"Clique aqui"). Título de
tela = substantivo ("Clientes"). Vazio diz o que fazer ("Convide a primeira pessoa"). Erro diz como
consertar, no campo, em uma linha. Sem emoji na interface; no máximo uma exclamação por tela.

| Faça | Não faça |
|---|---|
| "Não conseguimos salvar. Tente de novo." | "Ocorreu um erro inesperado (500)." |
| "Vence em 3 dias." | "ATENÇÃO: cobrança prestes a vencer!" |

## 7. No código

- Tema web: `@repo/brand/theme.css` + `@repo/ui/styles.css` no `globals.css` de cada app.
- Classes: `bg-background text-foreground`, `bg-card`, `bg-primary text-primary-foreground`,
  `text-primary-ink`, `text-muted-foreground`, `border-border`, `border-input`, `ring-ring`,
  `text-danger bg-danger-soft`, `text-success bg-success-soft`, `text-warning`, `text-info`.
- Componentes: `@repo/ui/components/<nome>` (shadcn). Novo: `cd packages/ui && pnpm dlx shadcn@latest add <nome>`
  e as regras de porte (`references/shadcn-port.md` da skill `web-design-system`).
- Mobile: `bg-app-bg`, `text-app-text`, `bg-app-primary` (mesmas variáveis).
```
