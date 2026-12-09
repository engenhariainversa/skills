// Config plugin: adota o ciclo de vida de UIScene no iOS.
// Copie para apps/mobile/plugins/with-scene-lifecycle.js e declare em app.json → plugins:
//   "./plugins/with-scene-lifecycle"
//
// Por quê: um app linkado com o SDK do iOS 27 (Xcode 27) que não adotou UIScene morre ao abrir
// (EXC_BREAKPOINT em _UIApplicationEvaluateRuntimeIssueForNoSceneLifecycleAdoption), antes de qualquer
// JS. O Expo SDK 57 já traz ExpoAppSceneDelegate, mas o template do prebuild ainda cria a janela no
// AppDelegate. É nativo: OTA NÃO corrige, só build novo.
//
// - Info.plist: uma window scene cujo delegate é o EXExpoAppSceneDelegate do Expo (cria a janela, sobe o
//   React Native e repassa URLs e user activities ao AppDelegate).
// - AppDelegate.swift: vira ExpoReactNativeFactoryProvider e deixa de criar a janela e de chamar
//   startReactNative.
// Se o template do Expo mudar e o código esperado não estiver lá, o prebuild FALHA em vez de gerar um app
// quebrado. Confira depois do prebuild: plutil -p ios/<App>/Info.plist | grep -A6 SceneManifest, e abra o
// build Release num simulador do iOS 27 recém-apagado. Revise ao subir o SDK do Expo (pode virar padrão).
const { withAppDelegate, withInfoPlist } = require('expo/config-plugins');

const SCENE_MANIFEST = {
  UIApplicationSupportsMultipleScenes: false,
  UISceneConfigurations: {
    UIWindowSceneSessionRoleApplication: [
      { UISceneConfigurationName: 'Default Configuration', UISceneDelegateClassName: 'EXExpoAppSceneDelegate' },
    ],
  },
};

/** O AppDelegate do template do Expo 57 passado para cenas. Lança erro se o template não bate. */
function sceneAppDelegate(original) {
  let src = original;
  src = src.replace(/class AppDelegate: ExpoAppDelegate \{/, 'class AppDelegate: ExpoAppDelegate, ExpoReactNativeFactoryProvider {');
  src = src.replace(/^\s*window = UIWindow\(frame: UIScreen\.main\.bounds\)\n/m, '');
  src = src.replace(/^\s*factory\.startReactNative\(\s*withModuleName: "main",\s*in: window,\s*launchOptions: launchOptions\)\n/m, '');
  if (!src.includes('ExpoReactNativeFactoryProvider {')) {
    throw new Error('with-scene-lifecycle: declaração da classe AppDelegate não encontrada');
  }
  if (src.includes('UIWindow(frame:') || src.includes('startReactNative(')) {
    throw new Error('with-scene-lifecycle: o AppDelegate ainda cria a janela ou sobe o React Native');
  }
  if (original.includes('FirebaseApp.configure()') && !src.includes('FirebaseApp.configure()')) {
    throw new Error('with-scene-lifecycle: FirebaseApp.configure() se perdeu');
  }
  return src;
}

function withScenePlist(config) {
  return withInfoPlist(config, (cfg) => {
    cfg.modResults.UIApplicationSceneManifest = SCENE_MANIFEST;
    return cfg;
  });
}

function withSceneAppDelegate(config) {
  return withAppDelegate(config, (cfg) => {
    if (cfg.modResults.language !== 'swift') throw new Error('with-scene-lifecycle: esperava um AppDelegate em Swift');
    cfg.modResults.contents = sceneAppDelegate(cfg.modResults.contents);
    return cfg;
  });
}

module.exports = (config) => withSceneAppDelegate(withScenePlist(config));
module.exports.sceneAppDelegate = sceneAppDelegate;
module.exports.SCENE_MANIFEST = SCENE_MANIFEST;
