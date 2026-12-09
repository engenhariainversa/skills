# O que as lojas exigem (e que reprova o app se faltar)

Cada item aqui já reprovou ou travou um app real. Resolva antes do primeiro envio para revisão.

## Excluir conta dentro do app (Apple 5.1.1(v), Play)

Se o app permite **criar** conta, precisa permitir **excluí-la por dentro do app**, sem e-mail nem atrito. A Play pede também um **link público** de exclusão.

- Botão "Excluir conta" numa tela "Conta" alcançável de qualquer estado (inclusive conta sem papel/onboarding incompleto). No web também.
- Confirmação forte: a lista do que acontece + digitar uma palavra (ex.: `EXCLUIR`). Login só social não tem senha para pedir de novo; a palavra é conferida no cliente **e** no servidor.
- Servidor, numa transação: apaga o que é da pessoa; **anonimiza** a linha do usuário em vez de apagá-la quando apagar cascatearia sobre dados de outras pessoas (e-mail trocado por um endereço `.invalid`, nome "Conta excluída", sem identificadores). Pendências financeiras canceladas; pagamentos quitados e auditoria ficam pelo prazo legal.
- Depois do commit: apaga no provedor de login (Firebase Auth etc.) e, com Sign in with Apple, **revoga o token na Apple** (REST `auth/revoke`). Falha externa não desfaz a exclusão; fica registrada.
- Política de privacidade com âncora própria, ex.: `https://<dominio>/privacidade#excluir-conta`, explicando o caminho no app e o que fica. É esse link que vai para a Play.
- É JS + backend: vai por OTA, sem build novo.

## Sign in with Apple (4.8)

Se o app oferece login social de terceiros (Google, Facebook), precisa oferecer **Sign in with Apple** no iOS.

- `expo-apple-authentication` + `"ios": { "usesAppleSignIn": true }` + o plugin no `app.json`. Mudança nativa: build novo.
- Botão **oficial** (`AppleAuthenticationButton`), só quando `isAvailableAsync()` é verdadeiro; no Android não aparece.
- Nonce: SHA-256 para a Apple, cru para quem valida (Firebase ou backend).
- A Apple entrega o **nome só no 1º login**: mande junto para o backend criar a conta.
- E-mail `@privaterelay.appleid.com` é um e-mail como outro; não tente casar com o real. Mostre ao usuário qual e-mail a conta tem.
- Capability no App ID: com assinatura automática e `-allowProvisioningUpdates`, o próprio archive liga. Plano B: developer.apple.com.

## Conta de revisão

O revisor não lê a sua caixa de e-mail nem recebe SMS. Se o login é por código/OTP ou só social, dê a ele um caminho:

- **Código de revisão** (preferido quando o login é por código): no admin, numa conta comum já com onboarding feito, "Ligar modo revisão" por 1, 3 ou 7 dias gera um código fixo de 6 dígitos mostrado **uma vez**; só o **hash** fica no banco. O revisor pede o código normalmente e digita o de revisão. Tentativas, bloqueio e expiração continuam valendo. Desligue depois da aprovação.
- **Conta demo** (login social): uma conta só para revisão, sem 2FA, com dados de exemplo; credenciais em `review.env` fora do git, aplicadas pelo `store-sync`.
- Explique o caminho nas notas de revisão (Apple) e em "Acesso ao app" (Play).

## Páginas legais

URL pública de **política de privacidade** (obrigatória nas duas lojas) e **termos**. Mantenha um inventário de dados no repo e teste que a política cita cada dado/terceiro do inventário. Âncora para exclusão de conta (acima).

## Criptografia

`"ios": { "infoPlist": { "ITSAppUsesNonExemptEncryption": false } }` quando o app só usa HTTPS/criptografia do sistema. Sem isso, cada build no TestFlight para pedindo a declaração de exportação.

## Permissões

Só as que o app usa, cada uma com o **porquê** em português (texto genérico reprova). Use a opção do plugin do módulo (`expo-location`, `expo-camera`, `expo-notifications`, `expo-tracking-transparency`) em vez de editar `infoPlist` à mão. Android: `android.permissions` só com o necessário. Rastreamento (ATT) só se houver rastreamento de fato.

## Push

- **Android 13+: crie o canal ANTES do prompt de permissão.** Canal de alta importância (`AndroidImportance.HIGH`, som, vibração, visível na tela de bloqueio) com `setNotificationChannelAsync`, idempotente, chamado antes de pedir permissão **e** a cada abertura logada (instalações antigas ganham o canal). Sem canal, a notificação chega silenciosa ou nem aparece. O backend envia com o `channelId` desse canal.
- iOS: `aps-environment` = `production` em build de loja (`APS_ENVIRONMENT` no perfil; o `app.config.js` grava o entitlement).
- Token: reenvie ao backend quando mudar; `DeviceNotRegistered` na resposta do envio apaga o dispositivo.
- Payload só com ids; o deep link do toque é validado (id presente, formato certo) e qualquer outra coisa é ignorada.
- Botão "enviar push de teste" no admin.
- O `projectId` do Expo (`extra.eas.projectId`) só existe como identidade do Expo Push Service (`getExpoPushTokenAsync`). Não há EAS Build nem EAS Update.

## iOS 27 / Xcode 27: UIScene

App linkado com o SDK 27 que não adotou o ciclo de vida de UIScene **fecha ao abrir** (`EXC_BREAKPOINT` em `_UIApplicationEvaluateRuntimeIssueForNoSceneLifecycleAdoption`), antes de qualquer JS. O template do prebuild do Expo 57 ainda cria a janela no AppDelegate. Correção: `scripts/plugins/with-scene-lifecycle.js` desta skill no `app.json`. É nativo: **OTA não corrige**. Teste o build Release num simulador do iOS 27 recém-apagado antes de enviar. Revise o plugin a cada upgrade do SDK do Expo.

## Antes de enviar para revisão

1. Versão da ficha = `expo.version` do build anexado.
2. Exclusão de conta no app + link na Play.
3. Sign in with Apple, se há login social.
4. Conta/código de revisão nas notas.
5. Privacidade (Apple) e Conteúdo do app (Play) preenchidos.
6. Capturas e ícones da skill `store-assets` (tamanhos exatos, sem alfa).
7. Build Release aberto num aparelho/simulador da versão mais nova do iOS.
