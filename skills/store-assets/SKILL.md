---
name: store-assets
description: Gera por script, a partir do SVG da marca, todos os assets visuais de um app Expo/React Native e da sua publicação - ícone do app, splash, ícone adaptativo do Android (primeiro plano na zona segura, fundo e monocromático), AppIcon.appiconset completo sem alfa, ícones de loja (App Store 1024, Play 512), capturas de tela por Playwright sobre o app rodando na web em modo demo (viewport 3x, relógio congelado) com moldura HTML nos tamanhos oficiais (iPhone 6,9" 1320x2868, 6,5" 1284x2778, Android 1080x1920) e feature graphic 1024x500, manifest.json e validação (tamanho exato, sem alfa); uma página no admin (só papel admin) com prévia, download por arquivo e .zip; e os ícones do site (icon.svg, apple-icon e opengraph-image via next/og) e a logo de e-mail como PNG inline (cid). Use sempre que o usuário falar em "ícone do app", "splash", "adaptive icon", "screenshots da loja", "capturas", "feature graphic", "AppIcon", "assets da App Store/Play", "imagem de compartilhamento", "favicon", "og:image" ou "logo no e-mail".
---

# Assets do app e das lojas, gerados da marca

Destilado de apps em produção que publicaram na App Store e no Google Play. Princípio: **um SVG da marca é a fonte de todo pixel**. Nada é desenhado à mão em tamanho fixo; tudo sai de um script, com nomes e tamanhos fixos, e os arquivos gerados são versionados no git (o build nativo e o revisor de PR enxergam exatamente o que vai para a loja).

## Arquivos desta skill

| Arquivo | Vai para | Papel |
|---|---|---|
| `scripts/config.example.mjs` | `apps/mobile/scripts/store-assets/config.mjs` | marca, tamanhos, as 5 telas, relógio, navegação (`captureScreens`) |
| `scripts/icons.mjs` | idem | ícone, adaptativo, monocromático, splash, favicon, AppIcon.appiconset, ícones de loja |
| `scripts/templates.mjs` | idem | moldura HTML das capturas e feature graphic |
| `scripts/generate.mjs` | idem | export web demo → Playwright → molduras → manifest → validação |
| `scripts/validate.mjs` | idem | tamanho exato, sem alfa, 2 a 10 capturas, arquivos fixos do app |
| `assets/admin/` | app admin (Next.js) | página "Assets das lojas" (só ADMIN) + componente |
| `assets/web/` | app web (Next.js) | `apple-icon.tsx`, `opengraph-image.tsx`, `logo-svg.ts` |

Dependências (devDependencies do app mobile): `sharp`, `playwright`. No admin: `fflate`.

## 1. Ícones e splash (nomes fixos)

`node scripts/store-assets/generate.mjs --icons-only` grava em `apps/mobile/assets/`:

| Arquivo | Tamanho | Regra |
|---|---|---|
| `icon.png` | 1024 | opaco, sem alfa, sem cantos (iOS e lojas aplicam a máscara) |
| `android-icon-foreground.png` | 1024 | símbolo dentro da **zona segura** (círculo de 66%): o Android corta até 1/3 da borda |
| `android-icon-background.png` | 1024 | cor sólida da marca |
| `android-icon-monochrome.png` | 1024 | símbolo numa cor só (ícones temáticos do Android 13+) |
| `splash-icon.png` | 1024 | símbolo com fundo transparente |
| `favicon.png` | 48 | web (`m.`) |

E no `app.json`:

```json
"icon": "./assets/icon.png",
"android": { "adaptiveIcon": {
  "foregroundImage": "./assets/android-icon-foreground.png",
  "backgroundImage": "./assets/android-icon-background.png",
  "monochromeImage": "./assets/android-icon-monochrome.png" } },
"plugins": [["expo-splash-screen", { "image": "./assets/splash-icon.png", "imageWidth": 160, "resizeMode": "contain", "backgroundColor": "<cor>" }]]
```

**Splash = primeiro frame.** Se o app tem splash animada em JS, o primeiro frame dela é idêntico à nativa (mesma cor, símbolo na mesma posição e largura) e a transição usa `SplashScreen.setOptions({ fade: true, duration: 200 })`: a troca nativa → JS fica invisível.

Ícone e splash são **nativos**: mudou, build de loja (OTA não troca).

## 2. Capturas e capas

```bash
pnpm --filter <app> exec playwright install chromium   # 1x por máquina
node scripts/store-assets/generate.mjs                  # tudo
```

1. `expo export --platform web --clear` com `EXPO_PUBLIC_API_MODE=mock` e `EXPO_PUBLIC_DEMO=1`: o app inteiro roda no navegador (react-native-web) contra o mock, com dados de exemplo bonitos e plausíveis, sem backend. `--clear` porque o Metro guarda `EXPO_PUBLIC_*` em cache.
2. Serve o export localmente; o Playwright abre um telefone de 393×852 pt a **3x**, locale e fuso fixos, e **relógio congelado** (`page.clock.install`): "há 2 min" e a hora na tela não mudam entre gerações, e o diff do PR mostra só o que mudou de verdade.
3. `captureScreens` (no `config.mjs`) navega com seletores acessíveis e captura as **5 telas**.
4. Cada captura entra numa **moldura HTML** (logo, título curto com um trecho em destaque, subtítulo, telefone) renderizada no tamanho exato: iPhone 6,9" **1320×2868**, 6,5" **1284×2778**, Android **1080×1920** (a Play recusa lado maior > 2× o menor). Feature graphic **1024×500**. Ícones de loja **1024** (App Store, sem alfa) e **512** (Play).
5. Tudo que vai para a loja é achatado para RGB sRGB **sem alfa** (a Apple recusa).
6. `manifest.json` lista arquivo, grupo, rótulo, medidas e bytes; `validate.mjs` falha em tamanho errado, alfa ou contagem fora de 2 a 10.

Para o app ter modo demo: o mock do client de API (skill `react-native-mobile-app`) com um conjunto de dados de demonstração e um botão de "entrar com conta de exemplo" visível só em mock.

## 3. Página no admin

`/assets-das-lojas`, **só papel ADMIN** (`notFound()` para os outros). Lê `public/store-assets/manifest.json` e mostra por grupo: prévia, medidas, peso e "Baixar" por arquivo; `.zip` por tamanho (as 5 capturas + capas, o pacote de um envio), `.zip` do `AppIcon.appiconset` e "Baixar tudo". O zip é montado no navegador (`fflate`, nível 0: PNG já é comprimido). Dentro do shell do admin, título e ações vão na PageBar (skill `spa-app-shell`).

O `generate.mjs` grava direto em `apps/<admin>/public/store-assets/`, e o `store-sync` (skill `mobile-release`) lê da mesma pasta. Os arquivos são públicos de propósito (vão para as lojas); o que é restrito é a página.

## 4. Web e e-mail

`references/web-and-email.md`: `app/icon.svg`, `app/apple-icon.tsx` e `app/opengraph-image.tsx` via `next/og` a partir do mesmo SVG; logo de e-mail como **PNG inline com `cid:`**, nunca SVG nem data URI.

## Premissas que a auditoria confere

- Um SVG da marca; ícones gerados por script, versionados, com os nomes fixos acima.
- Adaptativo com foreground, background e monochrome; `AppIcon.appiconset` completo; nada com alfa no que vai para a loja.
- Capturas geradas por script (não print manual), 5 por tamanho, tamanhos exatos, `manifest.json` válido.
- Página de assets no admin restrita a ADMIN.
- Web com `icon.svg`, `apple-icon` e `opengraph-image`; e-mail com logo `cid:`.

## Próximos passos

- Enviar as capturas e textos para as lojas por API: skill `mobile-release` (`store-sync`).
- Tokens e cores da marca de onde sai o SVG: skill `web-design-system`.
