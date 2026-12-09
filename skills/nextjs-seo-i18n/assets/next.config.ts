import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./i18n/request.ts");

const nextConfig: NextConfig = {
  transpilePackages: ["@repo/ui"],
  /**
   * Metadata sempre no <head>, para todo user agent. Sem isto o Next 15+ transmite título,
   * descrição e OG dentro do <body> para quem não está na lista de bots, e o Lighthouse/PageSpeed
   * (que não se identifica como bot) acusa "sem meta description". Site público não ganha nada
   * com o streaming de metadata.
   */
  htmlLimitedBots: /./,
};

export default withNextIntl(nextConfig);
