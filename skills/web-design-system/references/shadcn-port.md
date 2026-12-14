# Trazer um componente do shadcn para o `@repo/ui`

O shadcn não é dependência: é código que você copia e passa a ser seu. Por isso ele aceita a marca sem briga, e por isso cada componente que entra precisa de um porte curto. Faça sempre dentro do pacote:

```bash
cd packages/ui
pnpm dlx shadcn@latest add <nome>        # usa o components.json do pacote: cai em src/components/
```

O `components.json` aponta os aliases para `@repo/ui/...` e o CSS para `src/styles.css`: o CLI escreve no lugar certo e os imports internos (`@repo/ui/lib/utils`) resolvem tanto no pacote quanto nos apps. Rodar o CLI dentro de um app criaria uma segunda cópia do componente lá.

**Pitfall: `import { cn } from "cn"`.** Num pacote do monorepo sem `src/lib/utils.ts`, o CLI não acha o alias `utils`
e escreve um import que não resolve (`import { cn } from "cn"`, ou para um caminho inexistente). Crie
`src/lib/utils.ts` (o `assets/packages/ui/src/lib/utils.ts` desta skill) e o `components.json` **antes** do primeiro
`add`. Componente que já veio assim: corrija o import para `@repo/ui/lib/utils`.

## Checklist do porte

1. **Nada de cor solta.** O teste `no-loose-colors` aponta. Trocas comuns no código do shadcn:

   | Vem do shadcn | Vira |
   |---|---|
   | `text-white` (botão destrutivo) | `text-destructive-foreground` |
   | `bg-black/50` (overlay de Dialog/Sheet/AlertDialog) | `bg-background/80 backdrop-blur-sm` |
   | `bg-white`, `bg-zinc-950` | `bg-background` ou `bg-popover` |
   | `text-gray-500`, `text-neutral-500` | `text-muted-foreground` |
   | `bg-red-500`, `text-red-600` | `bg-destructive` / `text-danger` |
   | `bg-green-*`, `text-emerald-*` | `bg-success-soft` / `text-success` |

   Faltou variável? Token novo em `packages/brand/src/tokens.ts` (nos dois esquemas), `gen:css`, par de contraste em `contrast.ts` e, se for variável do shadcn, ligação em `styles.css`. Nunca cor nova direto no `@repo/ui`.

2. **Sem sombra.** Troque `shadow-xs`/`shadow-sm`/`shadow-md`/`shadow-lg` por `border` (o filete já vem de `border-border`). Exceção: menus e popovers flutuantes podem manter `shadow-md` se a borda sozinha não separar do fundo; decida uma vez e registre no `docs/brand.md`.

3. **`dark:` sai.** O shadcn escreve `dark:bg-input/30` porque a paleta dele não troca sozinha. A nossa troca (variáveis). Remova as variantes `dark:` ao portar; o `@custom-variant dark` do `styles.css` só existe para não quebrar código copiado com pressa.

4. **Tema sem `next-themes`.** O `sonner.tsx` do shadcn importa `useTheme` de `next-themes`. Troque por leitura do atributo:
   ```tsx
   const theme = typeof document === 'undefined' ? 'dark' : parseTheme(document.documentElement.dataset.theme);
   ```
   (`parseTheme` de `@repo/ui/lib/theme`: sem atributo vale o padrão, escuro.) Ou passe `theme` por prop a partir do layout. `next-themes` não entra: o tema vem do cookie lido no servidor.

5. **Controle nativo não.** Nada de `<select>`, `<input type="date">`, `window.confirm`/`alert`. Use `Select`, `DatePicker` (Calendar + Popover), `AlertDialog`. Nativo some do tema, muda de cara por navegador e não segue o teclado do resto.

6. **Alvo de toque.** Botão e item clicável com pelo menos 44 px de área no celular (`h-11` ou `min-h-11` abaixo de `md`). Ícone sozinho leva `aria-label`.

7. **Breakpoint do mobile.** Ao adicionar `sidebar`, o hook `hooks/use-mobile.ts` vem com 768 px. Para o shell (skill `spa-app-shell`), suba para 1024: abaixo de `lg` a sidebar vira Sheet.

8. **Texto no pacote só por prop.** Rótulos ARIA ("Fechar", "Mais ações") entram por prop com padrão em pt-BR, para o app traduzir sem fork do componente.

9. **Mostre no catálogo e teste.** Todo componente novo aparece em `/dev/components` nos estados que importam (padrão, foco, desabilitado, erro, carregando) e ganha teste de teclado/ARIA quando tem comportamento (abrir, fechar, navegar com setas).

## Migrar uma base que já tem cor solta

O teste vai acusar dezenas de linhas na primeira vez. Não silencie com `cor-ok`. Faça um codemod de uma passada com a tabela acima (sed/ts-morph por arquivo, revisando o diff), rode o teste até zerar e só então ligue-o na CI como obrigatório. Cada exceção que sobrar leva `cor-ok: <motivo>` na própria linha.
