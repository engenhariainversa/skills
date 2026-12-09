import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidateTag: vi.fn(), revalidatePath: vi.fn(), unstable_cache: (fn: unknown) => fn }));

import { revalidatePath, revalidateTag } from "next/cache";
import { POST } from "@/app/api/revalidate/route";

function post(key?: string, body?: unknown): Request {
  return new Request("http://landing.test/api/revalidate", {
    method: "POST",
    headers: { "content-type": "application/json", ...(key ? { "x-landing-key": key } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe("POST /api/revalidate", () => {
  beforeEach(() => vi.clearAllMocks());

  it("derruba o conteúdo quando o backend pede", async () => {
    const res = await POST(post("dev-landing-key"));
    expect(res.status).toBe(200);
    expect(revalidateTag).toHaveBeenCalledWith("site-content");
  });

  it("aceita só tags conhecidas e caminhos internos", async () => {
    await POST(post("dev-landing-key", { tags: ["posts", "inventada"], paths: ["/pt-BR/blog/x", "//fora.example", "https://fora.example"] }));
    expect(revalidateTag).toHaveBeenCalledTimes(1);
    expect(revalidateTag).toHaveBeenCalledWith("posts");
    expect(revalidatePath).toHaveBeenCalledTimes(1);
    expect(revalidatePath).toHaveBeenCalledWith("/pt-BR/blog/x");
  });

  it("recusa quem não tem a chave", async () => {
    expect((await POST(post())).status).toBe(403);
    expect((await POST(post("errada"))).status).toBe(403);
    expect(revalidateTag).not.toHaveBeenCalled();
  });
});
