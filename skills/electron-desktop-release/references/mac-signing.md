# Assinatura do macOS (com e sem Developer ID)

## Sem Developer ID: ad-hoc

Um app arm64 baixado (com quarentena) e **sem assinatura nenhuma** o macOS chama de "danificado e não pode ser aberto", sem opção em Ajustes. A assinatura do Electron é invalidada quando o electron-builder muda o bundle, então "sem configurar nada" dá exatamente isso. Com assinatura **ad-hoc** vira o aviso normal de desenvolvedor não identificado, que a pessoa libera.

Configuração (`assets/electron-builder.config.cjs` + `assets/build/adhoc-sign.cjs`):

```js
const macSigned = Boolean(process.env.CSC_LINK);
mac: {
  identity: macSigned ? undefined : null, // null: electron-builder não assina
  hardenedRuntime: macSigned,             // hardened + ad-hoc recusa os frameworks do Electron
  // …
},
afterPack: "build/adhoc-sign.cjs",        // codesign --force --deep --sign - <App>.app + --verify
```

- `identity: "-"` do electron-builder não serve: ele procura "-" no chaveiro antes de cair no ad-hoc.
- O `afterPack` roda antes de gerar dmg e zip, então os dois levam o app assinado.
- No workflow, sem `MAC_CSC_LINK`: `CSC_IDENTITY_AUTO_DISCOVERY=false` no `$GITHUB_ENV`. O chaveiro do Mac do runner pode ter certificados de outra pessoa ou projeto; sem isso o build assina com o que achar.
- Auto-update no macOS **não funciona** com ad-hoc: o Squirrel.Mac confere a assinatura do app novo contra a do instalado. Windows e AppImage se atualizam sem assinatura.

## Conferir (`scripts/verify-mac-signature.sh`)

Roda nos jobs do Mac (CI e release), depois do electron-builder:

- `codesign --verify --deep --strict` e `codesign -dv` com `Signature=adhoc` ou `Authority=` no `.app` da pasta, no `.app` de dentro do `.zip` (`ditto -x -k`) e no de dentro do `.dmg` (`hdiutil attach -readonly`);
- `REQUIRED_PLIST_KEYS="NSMicrophoneUsageDescription …"` confere os textos de permissão: sem eles o macOS encerra o app ao pedir o recurso;
- `spctl --assess` só informa (sem Developer ID ele sempre recusa).

"Abriu no Mac de quem buildou" não prova nada: lá o arquivo não tem quarentena. Teste baixando pelo navegador num Mac limpo.

## Com Developer ID e notarização

Cadastre os secrets e nada mais muda: o config liga assinatura, hardened runtime e notarização sozinho.

| Secret (GitHub Actions) | O que é |
|---|---|
| `MAC_CSC_LINK` | certificado **Developer ID Application** em `.p12`, em base64 |
| `MAC_CSC_KEY_PASSWORD` | senha do `.p12` |
| `APPLE_ID` | Apple ID da conta de desenvolvedor (notarização) |
| `APPLE_APP_SPECIFIC_PASSWORD` | senha de app gerada em appleid.apple.com |
| `APPLE_TEAM_ID` | Team ID da conta |
| `WIN_CSC_LINK` | certificado de assinatura de código do Windows em `.pfx`, em base64 |
| `WIN_CSC_KEY_PASSWORD` | senha do `.pfx` |

- Alternativa à senha de app: `APPLE_API_KEY` (caminho do `.p8`), `APPLE_API_KEY_ID`, `APPLE_API_ISSUER` (o config aceita os dois).
- `build/entitlements.mac.plist` com o mínimo do Electron com hardened runtime: `com.apple.security.cs.allow-jit`, `com.apple.security.cs.allow-unsigned-executable-memory`, e `com.apple.security.device.audio-input`/`camera` se o app usa.
- Binários nativos em `extraResources` também precisam ser assinados com o mesmo certificado (o electron-builder assina o que está dentro do bundle; confira com `codesign -dv` em cada um).
- Registre quem gerou cada certificado e quando vence: um Developer ID vencido quebra o auto-update de quem já instalou.
- Sem `WIN_CSC_LINK` o workflow só avisa (`::warning::`).
