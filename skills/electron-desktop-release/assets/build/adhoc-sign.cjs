// apps/desktop/build/adhoc-sign.cjs (afterPack do electron-builder).
// Sem Developer ID, assina o .app ad-hoc antes de gerar o dmg e o zip. Um app arm64 sem
// nenhuma assinatura (ou com a do Electron invalidada pelo empacotamento) o macOS chama de
// "danificado" e manda para o lixo; com ad-hoc vira o aviso normal de desenvolvedor não
// identificado, que a pessoa libera. Não use identity "-" do electron-builder: ele procura
// "-" no chaveiro antes de cair no ad-hoc.
const { execFileSync } = require("node:child_process");
const path = require("node:path");

exports.default = async function adhocSign(context) {
  // Com certificado (CSC_LINK), quem assina é o electron-builder
  if (context.electronPlatformName !== "darwin" || process.env.CSC_LINK) return;
  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  execFileSync("codesign", ["--force", "--deep", "--sign", "-", app], { stdio: "inherit" });
  execFileSync("codesign", ["--verify", "--deep", "--strict", "--verbose=2", app], { stdio: "inherit" });
};
