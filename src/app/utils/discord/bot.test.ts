import { NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase } from "@/test/fakeSupabase";

const state = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdmin: () => (state.db as { client: unknown }).client }));

import { requireDiscordPlayer } from "./bot";

describe("requireDiscordPlayer", () => {
  beforeEach(() => {
    const fake = createFakeSupabase();
    fake.tables.users = [
      { id: 1, username: "ana", discord_id: "111111111111", is_banned: false, total_points: 500, used_points: 0, adult_confirmed_at: 1700000000 },
      { id: 2, username: "pepe", discord_id: "222222222222", is_banned: false, total_points: 500, used_points: 0, adult_confirmed_at: null },
    ];
    state.db = fake;
  });

  it("deja jugar a quien confirmó que es mayor de edad", async () => {
    expect(await requireDiscordPlayer("111111111111")).toMatchObject({ id: 1, adult: true, points: 500 });
  });

  it("como en la extensión, sin confirmar la edad no se apuesta ni se vota", async () => {
    const refused = await requireDiscordPlayer("222222222222");
    expect(refused).toBeInstanceOf(NextResponse);
    const response = refused as NextResponse;
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ motivo: "MAYOR_EDAD", mensaje: "confirma en la web que eres mayor de edad" });
  });
});
