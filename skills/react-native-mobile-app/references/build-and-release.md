# Build, dev build e publicação

Sem EAS na nuvem. O build de desenvolvimento e o de release rodam numa máquina da equipe (Mac para iOS); release, OTA e lojas estão na skill **`mobile-release`**. Aqui fica o que o app precisa para chegar lá.

## Development build, não Expo Go

Qualquer módulo nativo fora do Expo Go (MMKV, crypto, SDK de mapa) exige **development build**: um app seu com `expo-dev-client` que carrega o JS do Metro. Faça desde o dia 1.

```bash
cd apps/mobile
pnpm exec expo run:ios          # prebuild local + compila + instala no simulador/aparelho (Mac com Xcode)
pnpm exec expo run:android      # idem com Android SDK (Mac ou Linux)
pnpm --filter mobile start      # nas próximas vezes: só o Metro; o dev build conecta nele
```

`ios/` e `android/` **não** são commitados: o `expo prebuild` os gera a partir do `app.json`/plugins (Continuous Native Generation). Mudança nativa = plugin/permissão/lib no config + novo dev build. Só JS? Metro basta.

## Ambientes e URL da API

- Desenvolvimento: `.env` local (`EXPO_PUBLIC_API_MODE`, `EXPO_PUBLIC_API_URL`), lido pelo `expo start`. Sem `.env`, modo mock.
- Release e OTA: `apps/mobile/scripts/profiles.mjs` (perfis `staging` e `production`), exportado com `EXPO_NO_DOTENV=1`. Não há `eas.json`.
- Todo `EXPO_PUBLIC_*` é embutido no bundle e legível: **nunca segredo**.
- Mudar a URL da API de um build instalado exige OTA (o perfil do canal) ou build novo.

## Pacotes do workspace

O app importa `@repo/api-contract` (e outros pacotes) de `dist/`. Os scripts de release e OTA rodam `turbo run build --filter=<app>^...` antes; no dev, `prestart` ou o Turborepo fazem o mesmo.

## Rodar sem Node na máquina

Num servidor sem Node, typecheck e testes rodam em container:

```bash
docker run --rm -u "$(id -u):$(id -g)" -e HOME=/tmp -e COREPACK_HOME=/tmp/cp -e COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
  -v "$PWD:/w" -w /w node:22 sh -c 'corepack pnpm@10 install && corepack pnpm@10 --filter @repo/api-contract build \
  && corepack pnpm@10 --filter mobile typecheck && corepack pnpm@10 --filter mobile test'
```

O Metro para desenvolver no aparelho roda numa máquina na mesma rede do celular (ou `expo start --tunnel`).

## Checks de CI

- Gate: `typecheck`, `test`, `lint` e um **bundle de release** (`EXPO_NO_DOTENV=1 pnpm exec expo export:embed --platform android --dev false --entry-file index.ts --bundle-output /tmp/x.bundle --assets-dest /tmp/assets --reset-cache`, dentro de `apps/mobile`). Ele pega dependência não declarada (pnpm) que o Jest não pega.
- **Não** é gate: `expo install --check`. Ele compara com o patch mais recente publicado para o SDK (consulta a rede na hora): o mesmo lockfile passa hoje e falha amanhã. Rode à mão antes de cada build de release (`pnpm --filter mobile deps:check`) e corrija com `expo install --fix` num PR próprio.

## Permissões

Declare no `app.json`, em pt-BR, com o **porquê** (a revisão da Apple rejeita texto genérico):

```json
"ios": { "infoPlist": { "NSCameraUsageDescription": "A câmera é usada para ..." } },
"plugins": [["expo-location", { "locationWhenInUsePermission": "Sua localização mostra as lojas perto de você." }]]
```

Prefira a opção do plugin do módulo (`expo-location`, `expo-camera`, `expo-image-picker`, `expo-notifications`, `expo-local-authentication`) a editar `infoPlist`. Android: só as permissões usadas em `android.permissions`.

## Push (expo-notifications)

- Plugin `["expo-notifications", { "color": "#..." }]`. O `projectId` do Expo (`extra.eas.projectId`, do projeto criado em expo.dev) existe **só** para `getExpoPushTokenAsync({ projectId })`; as credenciais APNs (.p8) e FCM v1 ficam no projeto do Expo Push Service. Sem EAS Build/Update.
- **Android: canal de alta importância criado ANTES do prompt de permissão** (Android 13+ quer um canal antes) e a cada abertura logada, idempotente:

```ts
await Notifications.setNotificationChannelAsync('<canal>', {
  name: '<Nome visível>',
  importance: Notifications.AndroidImportance.HIGH,
  sound: 'default',
  vibrationPattern: [0, 250, 250, 250],
  lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
});
```

  O backend envia com `channelId: '<canal>'`. Sem isso a notificação chega silenciosa.
- Token: `PUT /push-token` depois do login e de novo quando mudar; o backend apaga o dispositivo quando o envio responde `DeviceNotRegistered`.
- Payload só com ids. O toque vira rota por uma função pura testada (`routeForNotification(data)`), que valida o id e ignora o resto.
- iOS: `aps-environment` = `production` nos builds de loja (o `app.config.js` da `mobile-release` grava a partir do perfil).
- Precisa de dev build e aparelho físico.

## Checklist antes de um build de release

1. `pnpm --filter mobile typecheck && pnpm --filter mobile test` e o bundle de release (acima).
2. `pnpm --filter mobile deps:check` (manual) e `npx expo-doctor`.
3. `version`, `ios.buildNumber`, `android.versionCode` acima do último enviado.
4. Ícone, splash, nome, `bundleIdentifier`/`package` definitivos (trocar depois = app novo na loja). Ícones pela skill `store-assets`.
5. OTA configurado (URL, certificado, canal) **antes do 1º build**: skill `mobile-release`.
6. Build e envio: `node scripts/release.mjs <ios|android> <staging|production>` (skill `mobile-release`).
