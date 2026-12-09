---
name: mobile-release
description: Publica um app Expo/React Native sem EAS na nuvem - build local num Mac (iOS com expo prebuild --clean + xcodebuild archive/export + API key do App Store Connect e envio ao TestFlight; Android com gradlew e assinatura injetada, keystore fora do repo e senha no Keychain, APK + AAB), perfis staging/production num profiles.mjs em vez do eas.json, EXPO_NO_DOTENV e cache do Metro limpo, conferência da URL da API dentro do binário, OTA self-hosted (expo-updates + servidor compatível com o protocolo Expo Updates, manifests assinados, canais fixos no build, runtimeVersion fingerprint, produção a partir da tag), ficha da loja versionada aplicada por API (App Store Connect e Google Play) e o que as lojas exigem (excluir conta, Sign in with Apple, conta de revisão, push channel, UIScene). Use sempre que o usuário falar em "publicar o app", "TestFlight", "App Store", "Google Play", "gerar o IPA/APK/AAB", "build de release", "OTA", "expo-updates", "atualização sem loja", "tirar o EAS", "keystore", "App Store Connect API", "ficha da loja", "app reprovado", "excluir conta no app" ou "conta de revisão".
---

# Publicar o app mobile (sem EAS)

Destilado de apps Expo em produção que saíram do EAS Build/Update: o build roda num Mac da equipe, o OTA vem de um servidor próprio e a ficha da loja é código. Os scripts em `scripts/` são genéricos; copie para `apps/mobile/scripts/` (e `app.config.js`/`fingerprint.config.js` para `apps/mobile/`).

## Por que sem EAS

- Build local: sem fila, sem cota, sem upload do monorepo, credenciais na sua máquina.
- OTA self-hosted: o canal de entrega de código para os aparelhos fica sob seu controle, assinado com sua chave.
- `eas.json` sai do repo. O `projectId` do Expo fica no `app.json` **só** se o app usa o Expo Push Service (`getExpoPushTokenAsync` exige).

## Ordem (primeira vez)

1. **Credenciais e contas**: `references/credentials.md` (o que a pessoa faz, layout fora do repo, `.gitignore`, checklists App Store Connect/TestFlight e Google Play).
2. **OTA antes do 1º build**: `references/ota-self-hosted.md`. Binário sem URL/certificado nunca recebe update; consertar exige nova versão na loja.
3. **Perfis**: `scripts/profiles.mjs` com a URL da API e o canal de cada ambiente.
4. **Assets**: ícone, splash e capturas pela skill `store-assets`.
5. **Compliance**: `references/store-compliance.md` antes de enviar para revisão.
6. **Ficha**: `references/store-listing.md` + `scripts/store-sync/` (opcional, recomendado).

## Arquivos

| Arquivo | Vai para | Papel |
|---|---|---|
| `scripts/profiles.mjs` | `apps/mobile/scripts/` | env por perfil (`EXPO_PUBLIC_API_URL`, `OTA_CHANNEL`, `APS_ENVIRONMENT`); substitui o `eas.json` |
| `scripts/bundle-env.mjs` | idem | limpa o cache do Metro; confere a URL da API dentro do bundle |
| `scripts/release.mjs` | idem | `release <ios\|android> <staging\|production> [--no-upload]` |
| `scripts/ota-publish.mjs` | idem | `ota-publish <staging\|production> [-m] [--rollout-percentage N]` |
| `scripts/store-sync/` | idem | `--platform ios\|android [--dry-run]`, nunca envia para revisão |
| `scripts/app.config.js` | `apps/mobile/` | OTA condicional, canal, fingerprint, `aps-environment` |
| `scripts/fingerprint.config.js` | `apps/mobile/` | o que conta como mudança nativa |
| `scripts/plugins/with-scene-lifecycle.js` | `apps/mobile/plugins/` | UIScene para iOS 27 |
| `assets/store/` | `apps/mobile/store/` | modelo da ficha (listing.json + textos) |

No `package.json` do app:

```json
"start": "DISABLE_CODE_SIGNING=1 expo start --dev-client",
"release:ios": "node scripts/release.mjs ios",
"release:android": "node scripts/release.mjs android",
"ota:publish": "node scripts/ota-publish.mjs",
"store:sync": "node scripts/store-sync/index.mjs"
```

Dependências: `npx expo install expo-updates` e, para publicar com expo-open-ota, `eoas` em devDependencies (versão fixa).

## O que o release faz, e por quê

1. **Recusa** sem `version` + `ios.buildNumber`/`android.versionCode` no `app.json`. Não há auto-incremento: suba à mão acima do último enviado. Build queimado: sobe o número, nunca reaproveita.
2. **Recusa** sem a config de OTA (URL e certificado).
3. **Recusa** credenciais dentro do repo e dois releases ao mesmo tempo (uma plataforma por vez: dividem o cache do Metro e a máquina).
4. Exporta o perfil com `EXPO_NO_DOTENV=1`: um `.env` local nunca entra no binário.
5. Recompila os pacotes do workspace (`turbo run build --filter=<app>^...`): o app importa `dist/`.
6. `expo prebuild --platform <p> --clean`: `ios/` e `android/` são gerados do zero a cada build e nunca commitados.
7. **Apaga o cache do Metro**: ele guarda `EXPO_PUBLIC_*` já embutidos; sem isso, um build de produção depois de um de staging sai com a URL de staging.
8. Builda e **confere o bundle** dentro do archive iOS / APK / AAB: a URL da API do perfil está lá e a do outro perfil não. Falhou, nada é enviado.
9. iOS: `xcodebuild archive` + `-exportArchive` com assinatura automática pela **API key** (sem Apple ID no Xcode); envio ao TestFlight pelo próprio `xcodebuild` (`destination=upload`).
10. Android: `gradlew assembleRelease bundleRelease` com `-Pandroid.injected.signing.*` (o `build.gradle` gerado fica intocado), keystore fora do repo, senha do Keychain. APK para testadores (Firebase App Distribution), AAB para a Play (o 1º à mão).

## Fluxo do dia a dia

```bash
pnpm --filter <app> typecheck && pnpm --filter <app> test
pnpm --filter <app> exec expo install --check        # manual, antes do build (não é gate de CI)
node scripts/release.mjs ios staging                 # TestFlight
node scripts/release.mjs android staging --no-upload # APK + AAB em build/
node scripts/ota-publish.mjs staging -m "o que mudou"
git tag vX.Y.Z && node scripts/ota-publish.mjs production
```

Só JS mudou? OTA. Algo nativo (lib, plugin, permissão, ícone, splash)? Build de loja; o fingerprint impede o OTA de chegar a binários incompatíveis.

## Premissas que a auditoria confere

- Nenhum `eas.json`, `eas-build-*` ou `eas build/submit` em scripts/CI.
- `profiles.mjs` é a única fonte de URL de API por ambiente; `EXPO_NO_DOTENV=1` em release e OTA.
- `runtimeVersion.policy: fingerprint`, `fingerprint.config.js` presente, certificado público em `certs/`, `.gitignore` bloqueando `*.p8 *.jks *.pem` com a exceção do certificado.
- OTA de produção só a partir de tag; worktree limpa; uma máquina publica.

## Próximos passos

- Ícone, splash, capturas e página de assets no admin: skill `store-assets`.
- App em si (estrutura, NativeWind, estado, testes): skill `react-native-mobile-app`.
- Servidor de OTA com domínio e TLS: skill `docker-nginx-cloudflare-proxy`.
