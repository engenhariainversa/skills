# Variante: design system sem Tailwind (CSS puro sobre os mesmos tokens)

**O padrão desta skill é Tailwind** (`@repo/ui` com shadcn, `theme.css` gerado pelo brand). Esta é a variante para
quando o projeto não quer etapa de build de CSS: site de documentação, landing estática, app que já existe sem
Tailwind, ou um CSS que vários apps importam sem configurar `content`/`@source`. A fonte de tokens é a mesma
(`packages/brand/src/tokens.ts` → CSS gerado); só muda quem consome.

Por quê variante e não padrão: com Tailwind o porte do shadcn é quase cópia e o teste de cor solta cobre as classes;
sem ele, cada componente é reescrito em CSS à mão.

## Como fica

- **Classe por componente com prefixo do projeto**: `<prefixo>-<componente>` e `<prefixo>-<componente>-<parte>`
  (`ds-button`, `ds-card-title`). Prefixo curto e único, para não colidir com CSS de terceiros.
- **Variante e estado por atributo**, não por classe extra: `data-variant="secondary"`, `data-size="sm"`,
  `data-state="open|selected|checked"`. É o mesmo vocabulário que o Radix já põe nos elementos.
- **As variáveis do shadcn apontam para os tokens** do brand (`--primary: var(--app-primary)`, `--border:
  var(--app-border)`...), exatamente como no `styles.css` do `@repo/ui`. Os componentes só usam as variáveis do
  shadcn; nenhum hex no CSS de componente.
- **Tema só com CSS, escuro por padrão**: o mesmo `theme.css` gerado. Escuro em `:root`/`[data-theme='dark']`,
  claro em `[data-theme='light']` e "sistema" em `[data-theme='system']` + `@media (prefers-color-scheme: light)
  { [data-theme='system'] { ... } }`. Site sem JS nem cookie nasce escuro; para seguir o SO, `data-theme="system"`
  fixo no `<html>`. A escolha manual continua sendo o `data-theme` no `<html>` (skill padrão, passo 3).

```css
/* packages/brand/src/ui.css — importe depois do CSS dos tokens */
.ds-button {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px; padding: 9px 16px;
  font: inherit; font-weight: 600; cursor: pointer;
  color: var(--primary-foreground); background: var(--primary);
  border: 1px solid var(--primary); border-radius: var(--radius);
}
.ds-button:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
.ds-button:disabled, .ds-button[aria-disabled='true'] { opacity: 0.45; cursor: default; }
.ds-button[data-variant='secondary'] { color: var(--foreground); background: transparent; border-color: var(--input); }
.ds-button[data-variant='destructive'] { color: var(--destructive); background: transparent; border-color: var(--destructive); }
.ds-button[data-size='sm'] { padding: 7px 14px; }

.ds-table tr[data-state='selected'] td { background: var(--accent); }
```

```tsx
<button className="ds-button" data-variant="secondary" data-size="sm">Cancelar</button>
```

## Portar um componente do shadcn

1. Copie o JSX do shadcn; troque o `cva`/`cn` por `className="ds-<componente>"` mais `data-variant`/`data-size`
   vindos das props.
2. Reescreva as classes utilitárias como regras em `ui.css`, usando só as variáveis do shadcn.
3. Estados do Radix (`data-state`, `data-disabled`) já vêm no elemento: estilize por eles.
4. Mesmas regras do porte padrão (`shadcn-port.md`): sem sombra, sem `dark:`, sem `next-themes`, texto por prop,
   catálogo e teste de teclado.

O teste de cor solta continua valendo: ele já varre `.css` (hex e `rgb()` fora de `packages/brand` reprovam).
