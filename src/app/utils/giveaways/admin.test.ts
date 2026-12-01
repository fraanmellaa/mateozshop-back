import { describe, expect, it, vi } from "vitest";

import { createFakeSupabase } from "@/test/fakeSupabase";

const state = vi.hoisted(() => ({ db: null as unknown, refunds: [] as Array<{ userId: number; amount: number }> }));
vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdmin: () => (state.db as { client: unknown }).client }));
vi.mock("@/app/utils/points", () => ({
  refundPoints: async (userId: number, amount: number) => void state.refunds.push({ userId, amount }),
}));
vi.mock("@/app/utils/email", () => ({ sendCustomEmail: async () => true }));

import { deleteGiveaway } from "./admin";

describe("borrar un sorteo sin ganador", () => {
  it("devuelve todos los tickets, también más allá de las 1.000 primeras filas", async () => {
    const fake = createFakeSupabase();
    fake.tables.giveaways = [{ id: 5, cost: 10, winner: null, is_closed: false }];
    // 1.500 tickets: 900 del usuario 1 y 600 del usuario 2 (los últimos, más allá de la fila 1.000).
    fake.tables.giveaways_entries = Array.from({ length: 1500 }, (_, i) => ({ id: i + 1, giveaway_id: 5, user_id: i < 900 ? 1 : 2 }));
    state.db = fake;

    await deleteGiveaway(5);

    expect(state.refunds).toEqual([
      { userId: 1, amount: 9000 },
      { userId: 2, amount: 6000 },
    ]);
    expect(fake.tables.giveaways).toEqual([]);
  });
});
