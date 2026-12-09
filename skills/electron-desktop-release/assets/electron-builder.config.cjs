// apps/desktop/electron-builder.config.cjs
// Troque <app> (slug minúsculo, sem espaço), <App> (nome visível) e <dominio>.
// Assinatura e notarização ligam sozinhas quando os secrets existem; sem eles o Windows sai
// sem assinatura e o macOS com assinatura ad-hoc (build/adhoc-sign.cjs).
const env = process.env;

// macOS: Developer ID (.p12 em base64 no CSC_LINK) e notarização (Apple ID ou API key)
const macSigned = Boolean(env.CSC_LINK);
const notarize =
  macSigned &&
  Boolean((env.APPLE_ID && env.APPLE_APP_SPECIFIC_PASSWORD && env.APPLE_TEAM_ID) || (env.APPLE_API_KEY && env.APPLE_API_KEY_ID && env.APPLE_API_ISSUER));

// Feed do auto-update: URL fixa no app instalado; o web redireciona para a versão atual
const updatesUrl = env.APP_UPDATES_URL || "https://<dominio>/api/desktop/updates";

// Binários nativos da plataforma ALVO, fora do asar. Vai em mac/win/linux, nunca no topo:
// no build cruzado (Windows no Linux) a macro ${platform} vira a de quem builda.
const bin = (platform) => [{ from: `resources/bin/${platform}-\${arch}`, to: `bin/${platform}-\${arch}`, filter: ["**/*", "!manifest.json"] }];

/** @type {import("electron-builder").Configuration} */
module.exports = {
  afterPack: "build/adhoc-sign.cjs",
  appId: "com.example.<app>",
  // Nome visível (bundle, atalhos, instaladores). O app.name do Electron (pasta de dados e
  // item do chaveiro do safeStorage) vem do "name" do package.json: não mude um pelo outro.
  productName: "<App>",
  executableName: "<app>",
  directories: { output: "dist", buildResources: "build" },
  // Main, preload e renderer em bundles do electron-vite: nada de node_modules no app
  files: ["out/**/*", "package.json"],
  protocols: [{ name: "<app>", schemes: ["<app>"] }],
  publish: [{ provider: "generic", url: updatesUrl, channel: "latest" }],

  mac: {
    target: [
      { target: "dmg", arch: ["arm64"] },
      // o zip é o que o electron-updater baixa no macOS
      { target: "zip", arch: ["arm64"] },
    ],
    // vale para o zip (o padrão seria <App>-X-arm64-mac.zip); scripts/desktop/publish.sh espera este nome
    artifactName: "<app>-${version}-mac-${arch}.${ext}",
    icon: "build/icon.icns",
    // Toda permissão sensível precisa do texto de uso, senão o macOS encerra o app ao pedir
    // extendInfo: { NSMicrophoneUsageDescription: "…" },
    extraResources: bin("darwin"),
    // hardened runtime com assinatura ad-hoc recusa os frameworks do Electron: só com Developer ID
    hardenedRuntime: macSigned,
    gatekeeperAssess: false,
    entitlements: "build/entitlements.mac.plist",
    entitlementsInherit: "build/entitlements.mac.plist",
    // null = o electron-builder não assina (o afterPack assina ad-hoc); undefined = usa o CSC_LINK
    identity: macSigned ? undefined : null,
    notarize,
  },
  dmg: {
    artifactName: "<app>-${version}-mac-${arch}.${ext}",
    contents: [
      { x: 160, y: 190, type: "file" },
      { x: 440, y: 190, type: "link", path: "/Applications" },
    ],
  },

  win: {
    target: [{ target: "nsis", arch: ["x64"] }],
    icon: "build/icon.ico",
    extraResources: bin("win32"),
    // assina com WIN_CSC_LINK/WIN_CSC_KEY_PASSWORD quando existem
  },
  nsis: {
    artifactName: "<app>-${version}-win-${arch}-setup.${ext}",
    oneClick: true,
    perMachine: false,
    deleteAppDataOnUninstall: false,
  },

  linux: {
    target: ["AppImage", "deb"],
    icon: "build/icons",
    // icon.png: o da janela no Linux (src/main/window.ts)
    extraResources: [...bin("linux"), { from: "build/icons/512x512.png", to: "icon.png" }],
    category: "Utility",
    maintainer: "<App> <contato@example.com>",
  },
  // o AppImage é o que o electron-updater atualiza no Linux; o .deb não se atualiza sozinho
  appImage: { artifactName: "<app>-${version}-linux-x86_64.${ext}" },
  deb: {
    packageName: "<app>",
    artifactName: "<app>-${version}-linux-amd64.${ext}",
    // padrão do electron-builder + libs que seus binários nativos carregam (ldd … | grep "not found")
    depends: ["libgtk-3-0", "libnotify4", "libnss3", "libxss1", "libxtst6", "xdg-utils", "libatspi2.0-0", "libuuid1", "libsecret-1-0"],
  },
};
