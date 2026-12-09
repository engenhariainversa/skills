# Pitfalls do Electron

Formato: **Sintoma** → **Causa** → **Regra**. Procure a mensagem de erro aqui antes de depurar.

## Build e empacotamento

### Instalador do Windows feito no Linux sai com os binários do Linux
- **Sintoma:** `win-unpacked/resources/bin` tem `linux-x64` e nenhum `.exe`. O build não dá erro.
- **Causa:** em `extraResources` no topo da config, `${platform}` é o `process.platform` de quem builda. Só `${arch}` segue o alvo.
- **Regra:** `extraResources` dentro de `mac`, `win` e `linux`, com a plataforma escrita por extenso. Depois de um build cruzado, `ls dist/*-unpacked/resources/bin`.

### Release falha no publish: "falta <app>-X-mac-arm64.zip"
- **Sintoma:** os builds passam e o publish não acha o zip; o log mostra `…-X-arm64-mac.zip`.
- **Causa:** só o `dmg` tinha `artifactName`; o zip usou o padrão do electron-builder. A CI de PR com `--dir` não gera zip e não pega.
- **Regra:** `artifactName` explícito em todo alvo procurado por nome (`mac.artifactName` cobre o zip); `publish.sh --check` em cada job de build, logo depois do electron-builder.

### Binário de terceiro some e a CI quebra com 404
- **Sintoma:** o download da build fixada dá 404 depois de semanas verde.
- **Causa:** o upstream apaga builds antigas; o cache da CI escondia o problema até expirar.
- **Regra:** cache de vendor local com o hash no nome e um espelho seu. Nunca a tag `latest`.

### Electron no Linux aborta: "SUID sandbox helper binary … not configured correctly"
- **Sintoma:** o app empacotado ou o Electron em container cai na hora; o AppImage reclama de `libfuse.so.2`.
- **Causa:** Ubuntu 24.04+ restringe user namespaces sem perfil do AppArmor, e o Chromium cai no `chrome-sandbox` (precisa de root + setuid). Em container, o seccomp do Docker bloqueia o mesmo caminho.
- **Regra:** distribua `.deb` como principal (instala perfil e setuid); AppImage como alternativa documentada com `--no-sandbox` e `libfuse2`. Em container de CI, `--no-sandbox` é esperado.

### Recurso nativo falha só no container/na máquina de outra pessoa
- **Sintoma:** um binário embutido "não roda" e o app só registra a falha; no host funciona.
- **Causa:** o binário carrega uma lib do sistema (ex.: `libgomp.so.1`) que o host tinha e a imagem não.
- **Regra:** `ldd <binário> | grep "not found"` primeiro. O que faltar vai no `deb.depends` e na imagem do runner.

## Assinatura

### macOS: "<App> is damaged and can't be opened"
- **Sintoma:** o `.dmg` baixado pelo navegador abre com "danificado", sem opção em Ajustes. No log: `skipped macOS code signing reason=identity explicitly is set to null`.
- **Causa:** sem Developer ID o app sai sem assinatura válida (o empacotamento invalida a do Electron). No Apple Silicon, app em quarentena sem assinatura vira "danificado".
- **Regra:** `afterPack` com `codesign --force --deep --sign -`; `hardenedRuntime` só com Developer ID (com ad-hoc ele recusa os frameworks do Electron); `verify-mac-signature.sh` no `.app`, no `.zip` e no `.dmg`. Teste baixando pelo navegador, não no Mac que buildou.

### Build assinado com o certificado errado
- **Sintoma:** o app sai assinado por uma identidade que ninguém configurou.
- **Causa:** sem `CSC_LINK`, o electron-builder procura certificados no chaveiro do Mac do runner.
- **Regra:** sem `MAC_CSC_LINK`, `CSC_IDENTITY_AUTO_DISCOVERY=false` no workflow.

### App fecha ao pedir microfone/câmera no macOS
- **Sintoma:** o app some ao pedir permissão, sem erro.
- **Causa:** falta o texto de uso (`NSMicrophoneUsageDescription` etc.) no `Info.plist`.
- **Regra:** `mac.extendInfo` com o texto e `REQUIRED_PLIST_KEYS` no `verify-mac-signature.sh`.

## Runtime

### Renomear o app "apaga" o login e os dados
- **Sintoma:** depois de mudar o nome, a pessoa aparece deslogada e sem arquivos.
- **Causa:** `app.name` vem do `package.json` embutido e define a pasta de dados e, no macOS, o item do chaveiro do `safeStorage`.
- **Regra:** nome visível só no `productName` do electron-builder; `package.json` com nome fixo e um teste que falha se ele mudar. Renomear de verdade exige migração.

### net.fetch falha com `net::ERR_INVALID_ARGUMENT`
- **Sintoma:** um upload pelo main falha antes de sair; o teste com fetch falso passava.
- **Causa:** `content-length` definido à mão. No `net` do Chromium, esse cabeçalho é da pilha de rede.
- **Regra:** no `net.fetch`, só cabeçalhos de aplicação; nunca `content-length`, `host` ou `connection`. Fluxo de rede do main tem e2e contra a API falsa.

### Fechar o app trava no Mac (ou mostra um diálogo de erro)
- **Sintoma:** `app.close()` estoura o timeout no e2e do Mac; quem usa vê um alerta ao sair durante um download.
- **Causa:** cancelar um `fetch` do Node no main gera uma exceção não capturada no TLS do Node; o Electron abre `dialog.showErrorBox` (modal) e a saída para nele.
- **Regra:** download cancelável no main usa `net.fetch`. Travou no Mac: `sample <pid> 3`; `NSAlert runModal` é diálogo, não deadlock.

### Redirect para `<app>://` deixa a aba carregando
- **Sintoma:** o app volta logado, mas a aba do navegador fica no provedor ou girando para sempre.
- **Causa:** 302/307 para esquema próprio não termina em documento nenhum.
- **Regra:** termine o fluxo numa página que dispara o deep link por JS uma vez, com botão de reserva; o app aceita o link repetido em silêncio.

### Logout inesperado quando um serviço de terceiro falha
- **Sintoma:** o token de um terceiro (ex.: Google) vence e o app desloga a pessoa.
- **Causa:** a API respondeu 401, que o cliente lê como "sua sessão caiu".
- **Regra:** 401 só para a sessão do próprio app; falha de credencial de terceiro é 409 com mensagem de reconectar.

### Imagem local não aparece, sem erro de rede
- **Sintoma:** prévia de imagem em branco; o console fala só em "não decodifica".
- **Causa:** a CSP do renderer não lista `blob:` (ou `media:`) em `img-src`/`media-src`.
- **Regra:** recurso local novo, confira a diretiva da CSP junto.

## e2e

### Electron não abre: "Could not open the default X display"
- **Sintoma:** e2e numa máquina Linux sem monitor; sem xvfb e sem sudo.
- **Causa:** o Chromium no Linux precisa de X11/Wayland.
- **Regra:** `--ozone-platform=headless` antes de procurar xvfb. Nesse modo o `safeStorage` fica indisponível e a janela nasce pequena (`setSize(1440, 900)`).

### "Target page, context or browser has been closed" ao clicar
- **Sintoma:** um clique que chama `window.confirm` derruba o app no headless, mesmo com `page.on("dialog")`.
- **Causa:** o Electron mostra o confirm num diálogo nativo que o headless não abre. `shell.trashItem` também rejeita no `/tmp` (sem Lixeira).
- **Regra:** stub de `window.confirm` no renderer e de `shell.trashItem` no main desde o início.

### Teste de tamanho passa no Linux e falha no Mac
- **Sintoma:** `resizeContent(480)` recebe 900 só no macOS.
- **Causa:** o macOS respeita o `minWidth` da janela; o Linux headless não.
- **Regra:** nunca peça largura abaixo do `minWidth` no e2e.

### Shift + roda não rola na horizontal no Mac
- **Sintoma:** e2e de rolagem horizontal falha só no macOS.
- **Causa:** fora do Mac o Chromium converte Shift + roda em horizontal; no Mac quem converte é o sistema, e o evento sintético chega vertical.
- **Regra:** trate `shiftKey && deltaX === 0` no próprio handler de `wheel`.

### e2e num worktree novo: `spawnSync <binário> ENOENT`
- **Sintoma:** o teste não acha o binário nativo; depois `toBeDisabled()` falha num `<fieldset disabled>`.
- **Causa:** `resources/bin/` fica fora do git; e o Playwright só trata controles nativos como desabilitáveis.
- **Regra:** ligue os binários por symlink ao criar o worktree; confira um botão dentro do fieldset.
