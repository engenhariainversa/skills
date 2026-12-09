// next.config.ts de um app Next em apps/<app> (copie e ajuste transpilePackages).
import path from 'node:path';
import type { NextConfig } from 'next';

// Raiz do monorepo, duas pastas acima de apps/<app>.
const root = path.join(__dirname, '../..');

const nextConfig: NextConfig = {
  // Runtime da imagem = .next/standalone (só os arquivos rastreados). Com a raiz como tracing root, o
  // standalone leva os packages do workspace e o server fica em .next/standalone/apps/<app>/server.js.
  // public/ e .next/static NÃO vão junto: o Dockerfile copia os dois.
  output: 'standalone',
  outputFileTracingRoot: root,
  // Packages consumidos como fonte (exports apontando para src/*.ts). Os consumidos via dist/ não entram aqui.
  transpilePackages: ['@repo/ui', '@repo/graphql'],
};

export default nextConfig;
