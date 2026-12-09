import { ImageResponse } from "next/og";
import { SITE_NAME } from "@/lib/seo";

export const dynamic = "force-static";

/**
 * Imagem de compartilhamento (1200x630) gerada no build, a mesma para toda página e idioma:
 * sem texto a traduzir. Para uma imagem por página, use `opengraph-image.tsx` no segmento.
 */
export function GET() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: "#0b0b0c", color: "#f5f5f5" }}>
        <div style={{ fontSize: 140, fontWeight: 800, letterSpacing: "-0.04em" }}>{SITE_NAME}</div>
      </div>
    ),
    { width: 1200, height: 630 },
  );
}
