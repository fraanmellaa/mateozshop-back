import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase } from "@/test/fakeSupabase";

const state = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdmin: () => state.client }));

import { createStreamPrediction } from "./index";

const input = { question: "¿Cuánto paga el bono?", kind: "number" as const };

// Sin directo, solo el admin (el streamer) abre predicciones, para probar (0056).
describe("abrir un «¿cuánto paga?» sin directo", () => {
  let fake: ReturnType<typeof createFakeSupabase>;
  let withMigration: boolean;

  beforeEach(() => {
    fake = createFakeSupabase();
    fake.tables.app_settings = [];
    withMigration = true;
    fake.rpcs.stream_prediction_create = (args) =>
      args.p_allow_offline ? { ok: true, id: 9 } : { ok: false, reason: "NOT_LIVE" };
    state.client = {
      from: fake.client.from,
      // Sin la 0056 la función no acepta p_allow_offline.
      rpc: async (fn: string, args: Record<string, unknown> = {}) =>
        !withMigration && "p_allow_offline" in args
          ? { data: null, error: { code: "PGRST202", message: `Could not find the function public.${fn}` } }
          : fake.client.rpc(fn, args),
    };
  });

  it("el admin la abre sin directo; sin allowOffline (mods) sigue pidiendo directo", async () => {
    await expect(createStreamPrediction(input, "admin", { allowOffline: true })).resolves.toEqual({ id: 9 });
    await expect(createStreamPrediction(input, "un_mod")).rejects.toMatchObject({ code: "NOT_LIVE" });
    const sent = fake.calls.filter((call) => call.fn === "stream_prediction_create").map((call) => call.args.p_allow_offline);
    expect(sent).toEqual([true, undefined]);
  });

  it("sin la migración 0056, la del admin se intenta como siempre (solo en directo)", async () => {
    withMigration = false;
    await expect(createStreamPrediction(input, "admin", { allowOffline: true })).rejects.toMatchObject({ code: "NOT_LIVE" });
  });

  it("el premio elegido en el panel sustituye al de los ajustes", async () => {
    await createStreamPrediction(input, "admin", { allowOffline: true, winnerPoints: 5000 });
    await createStreamPrediction(input, "admin", { allowOffline: true });
    const points = fake.calls.filter((call) => call.fn === "stream_prediction_create").map((call) => call.args.p_winner_points);
    expect(points).toEqual([5000, 2500]);
  });

  it("un mod no puede poner un premio mayor que el de los ajustes (sí uno menor)", async () => {
    await createStreamPrediction(input, "admin", { allowOffline: true, winnerPoints: 50_000, capToDefault: true });
    await createStreamPrediction(input, "admin", { allowOffline: true, winnerPoints: 1000, capToDefault: true });
    await createStreamPrediction(input, "admin", { allowOffline: true, capToDefault: true });
    const points = fake.calls.filter((call) => call.fn === "stream_prediction_create").map((call) => call.args.p_winner_points);
    expect(points).toEqual([2500, 1000, 2500]);
  });
});
