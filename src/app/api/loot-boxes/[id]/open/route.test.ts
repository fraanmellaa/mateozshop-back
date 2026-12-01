import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ opened: 0 }));
// rate_limit_hit no existe en la base de mentira: queda la capa en memoria.
vi.mock("@/lib/supabase/admin", () => ({
  getSupabaseAdmin: () => ({ rpc: async () => ({ data: null, error: { code: "PGRST202", message: "rate_limit_hit" } }) }),
}));
vi.mock("@/app/utils/economy/monthly", () => ({ isResetBlocking: async () => false }));
vi.mock("@/app/utils/users", () => ({ getUserByDiscordId: async () => ({ id: 7, email: "x@example.com" }) }));
vi.mock("@/app/utils/email", () => ({ sendWinnerNotificationEmail: async () => true }));
vi.mock("@/app/utils/lootBoxes", () => ({
  openLootBox: async () => {
    state.opened += 1;
    return { opening_id: state.opened, prize: { kind: "points", name: "100 pts", fallback: false }, balance: 0 };
  },
}));

import { POST } from "./route";

const open = (body: Record<string, unknown>) =>
  POST(new NextRequest("https://back.test/api/loot-boxes/3/open", { method: "POST", body: JSON.stringify(body) }), {
    params: Promise.resolve({ id: "3" }),
  });

describe("abrir una caja dos veces con la misma petición", () => {
  beforeEach(() => {
    state.opened = 0;
  });

  it("el doble envío (mismo request_id) no abre ni cobra otra caja", async () => {
    const body = { discord_id: "123456789012345678", request_id: "abcd1234efgh" };
    expect((await open(body)).status).toBe(200);
    const second = await open(body);
    expect(second.status).toBe(409);
    expect(await second.json()).toMatchObject({ error: "DUPLICATE_REQUEST" });
    expect(state.opened).toBe(1);
    // Otra apertura (otro id) sí vale.
    expect((await open({ ...body, request_id: "zzzz9999yyyy" })).status).toBe(200);
    expect(state.opened).toBe(2);
  });
});
