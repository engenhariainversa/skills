// O que conta como "mudança nativa" para a runtimeVersion (política fingerprint, app.config.js).
// Copie para apps/mobile/fingerprint.config.js.
//
// - ExpoConfigVersions: version/buildNumber/versionCode ficam FORA do hash. O buildNumber sobe a cada
//   build; se contasse, cada build teria um runtime próprio e um OTA chegaria a um build só.
// - ExpoConfigRuntimeVersionIfString: um runtimeVersion fixo em string não entra no hash.
// - PackageJsonAndroidAndIosScriptsIfNotContainRun: scripts "ios"/"android" do package.json não contam.
// - GitIgnore: o .gitignore nunca muda o app nativo.
// Todo o resto (libs nativas, plugins, permissões, app.json, app.config.js) entra: mudou, build novo.
const { SourceSkips } = require('expo/fingerprint');

/** @type {import('expo/fingerprint').Config} */
module.exports = {
  sourceSkips:
    SourceSkips.ExpoConfigVersions |
    SourceSkips.ExpoConfigRuntimeVersionIfString |
    SourceSkips.PackageJsonAndroidAndIosScriptsIfNotContainRun |
    SourceSkips.GitIgnore,
};
