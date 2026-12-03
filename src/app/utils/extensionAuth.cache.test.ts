import { NextRequest } from "next/server";
import { beforeAll, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ reads: 0, banned: false }));
vi.mock("@/lib/supabase/admin", () => ({
  getSupabaseAdmin: () => ({
    from: () => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        limit: async () => {
          db.reads += 1;
          return { data: [{ id: 4, discord_id: "d4", username: "ana", total_points: 100, used_points: 0, is_banned: db.banned }], error: null };
        },
      };
      return chain;
    },
  }),
}));

process.env.EXTENSION_JWT_SECRET = "secreto-de-prueba-de-la-extension-para-tests";
const { requireExtensionUser, signExtensionToken } = await import("./extensionAuth");

let token = "";
beforeAll(async () => {
  token = await signExtensionToken("d4");
});
const req = (method: string) =>
  new NextRequest("http://localhost/api/extension/games/crash/round", { method, headers: { authorization: `Bearer ${token}` } });

describe("extensión · lectura del usuario", () => {
  it("los sondeos (GET) comparten la lectura 1 s; lo que mueve puntos (POST) lee siempre", async () => {
    db.reads = 0;
    for (let i = 0; i < 20; i++) expect((await requireExtensionUser(req("GET"))).ok).toBe(true);
    expect(db.reads).toBe(1);
    await requireExtensionUser(req("POST"));
    await requireExtensionUser(req("POST"));
    expect(db.reads).toBe(3);
  });

  it("un baneo se nota en menos de un segundo, y en el acto en lo que mueve puntos", async () => {
    db.banned = true;
    const post = await requireExtensionUser(req("POST"));
    expect(post.ok && post.user.is_banned).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const get = await requireExtensionUser(req("GET"));
    expect(get.ok && get.user.is_banned).toBe(true);
  });
});
