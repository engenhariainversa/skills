# Credenciais: onde ficam e o que a pessoa faz

Nada de assinatura, chave ou token entra no repositório. Tudo fica numa pasta da máquina que builda (um Mac fixo), com permissão restrita, e o repo só tem o certificado **público** de OTA.

## Layout fora do repo

```
~/.config/<slug>/              (700)  RELEASE_CREDENTIALS_DIR troca o caminho
  release.env                  (600)  ASC_KEY_ID, ASC_ISSUER_ID, [ASC_KEY_PATH], [APPLE_TEAM_ID],
                                      [ANDROID_KEYSTORE], [ANDROID_KEY_ALIAS]
  AuthKey_<ASC_KEY_ID>.p8      (600)  API key do App Store Connect (build, upload e store-sync)
  android/upload.jks           (600)  keystore de upload do Android
  review.env                   (600)  REVIEW_CONTACT_*, REVIEW_DEMO_USER, REVIEW_DEMO_PASSWORD
  play-service-account.json    (600)  conta de serviço do Play (store-sync)
  google-services.json, GoogleService-Info.plist   Firebase, se usado (lidos pelo app.config.js)
  ota-token                    (600)  alternativa ao Keychain para o token de publicação de OTA
Keychain do macOS:
  <slug>-android-keystore      senha da keystore (store e key iguais)
  <slug>-ota-token             token de publicação de OTA
```

`<slug>` é o `expo.slug`. Os scripts recusam credenciais dentro do repositório. Variáveis de ambiente têm precedência sobre os arquivos (útil em outra máquina, nunca em CI pública).

Gravar no Keychain sem eco: `security add-generic-password -U -s <slug>-android-keystore -a <slug> -w`.

**Duas contas Expo na mesma máquina.** O `expo`/`eas` guarda a sessão em `~/.expo`, uma por usuário do sistema, e
usa a que estiver lá: o comando roda logado na conta errada (projeto "não encontrado", ou publicado no lugar errado).
Confira com `expo whoami` antes de publicar e, para a outra conta, aponte o `HOME`:
`HOME=<home da outra conta> pnpm exec expo whoami` (e o mesmo prefixo em todo comando da release).

## .gitignore do app

```gitignore
/ios
/android
/build
*.jks
*.keystore
*.p8
*.p12
*.key
*.mobileprovision
*.pem
!certs/ota-certificate.pem
credentials/
credentials.json
google-services.json
GoogleService-Info.plist
.env
.env*.local
```

## O que a pessoa faz (o agente não tem como)

1. **Conta Apple Developer** (paga, anual) e acesso de Admin/App Manager no App Store Connect.
2. **API key do App Store Connect**: Usuários e acesso → Integrações → App Store Connect API → chave de equipe com papel **App Manager**. Baixe a `.p8` (só uma vez) e anote Key ID e Issuer ID. Guarde em `~/.config/<slug>/` com `chmod 600`.
3. **Conta Google Play Console** (taxa única) e, para o store-sync, uma **conta de serviço** (abaixo).
4. **Keystore de upload do Android**, gerada uma vez:
   ```bash
   keytool -genkeypair -v -storetype PKCS12 -keystore ~/.config/<slug>/android/upload.jks \
     -alias upload -keyalg RSA -keysize 4096 -validity 10000
   ```
   **Backup** da keystore e da senha num cofre. Perdida: no Play, a chave de upload só se troca pelo suporte; fora da Play, todo aparelho precisa desinstalar o app. Use a **mesma** keystore em todo build (o aparelho só aceita atualização assinada pela mesma chave).
5. **Firebase** (se usar login Google, App Distribution ou FCM): projeto, apps Android/iOS com o bundle id definitivo, **SHA-1 e SHA-256 da keystore de release** cadastrados no app Android (`keytool -list -v -keystore ...`). Sem o SHA, o login Google falha só no build de release.
6. Token de publicação do servidor de OTA, no Keychain.

## Checklist: criar o app no App Store Connect + TestFlight

1. developer.apple.com → Identifiers: registre o App ID `<com.dominio.app>` (definitivo) com as capabilities usadas (Push, Sign in with Apple). A assinatura automática liga as que faltarem no archive.
2. App Store Connect → Apps → **+** Novo app: plataforma iOS, nome, idioma principal (pt-BR), bundle id, SKU.
3. `app.json`: `ios.bundleIdentifier`, `ios.appleTeamId`, `ios.buildNumber` (começa em `"1"`), `version`.
4. `node scripts/release.mjs ios staging` (ou `production`). O build aparece em TestFlight após o processamento (minutos a ~1 h).
5. TestFlight → grupo **interno** com os usuários do App Store Connect (acesso automático a cada build). Grupo externo exige revisão beta da Apple.
6. Declaração de criptografia: resolvida pelo `ITSAppUsesNonExemptEncryption: false`.
7. Para a loja: crie a versão com o mesmo número do `expo.version`, rode o `store-sync`, preencha Privacidade do app, anexe o build e envie (pela pessoa).

## Checklist: criar o app no Google Play

1. Play Console → **Criar app**: nome, idioma padrão pt-BR, app (não jogo), gratuito ou pago (gratuito não volta a pago).
2. `app.json`: `android.package` (definitivo) e `android.versionCode` (começa em `1`).
3. `node scripts/release.mjs android staging` gera APK + AAB assinados com a keystore de upload.
4. **1º AAB à mão**: Teste e lançamento → Teste interno → Criar versão → envie o `.aab`. Aceite a **assinatura de apps do Google Play** (o Google guarda a chave de app; a sua vira chave de upload). O nome do pacote fica preso a esse envio.
5. Testadores internos por lista de e-mails; o link de opt-in instala pela Play. Para testes fora da Play, o APK vai pelo Firebase App Distribution (`appdistribution:distribute`; num projeto novo crie o grupo com `appdistribution:groups:create` antes, a listagem dá 404 até existir o 1º recurso).
6. Conta de serviço para o store-sync: Google Cloud do mesmo projeto → IAM → Contas de serviço → criar (sem papel no projeto) → chave JSON; ative a **Google Play Android Developer API**. No Play Console → Usuários e permissões → convide o e-mail da conta com acesso ao app (ver informações, editar rascunhos, gerenciar presença na loja). Pode levar até 24 h para valer.
7. Conteúdo do app (sem API): política, acesso ao app, anúncios, IARC, público-alvo, segurança dos dados, link de exclusão de conta.
8. Produção: em conta pessoal nova a Play exige um período de teste fechado com testadores antes de liberar produção; confira a regra vigente no console.
