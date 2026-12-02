import { describe, expect, it } from "vitest";

import { GameError } from "./errors";
import { gameErrorResponse } from "./http";

describe("errores de los juegos", () => {
  it("si la base de datos no contesta a tiempo: 503 con un mensaje claro", async () => {
    const error = new Error("crash_tick failed: AbortError: The operation was aborted due to timeout");
    const response = gameErrorResponse(error, "extension");
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ success: false, error: "SERVER_BUSY", mensaje: expect.stringMatching(/lento/) });
  });

  it("los errores conocidos llevan su mensaje en español", async () => {
    const response = gameErrorResponse(new GameError("BETS_CLOSED", 409), "extension");
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: "BETS_CLOSED", mensaje: expect.stringMatching(/cerradas/) });
  });
});

describe("con Supabase colgado de verdad (cliente real, fetch que no contesta)", () => {
  it("la jugada acaba en 503 SERVER_BUSY en vez de quedarse esperando", async () => {
    const { createClient } = await import("@supabase/supabase-js");
    const { fetchWithTimeout } = await import("@/lib/supabase/admin");
    const { dbError } = await import("./errors");
    const hanging: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)));
    const client = createClient("https://x.supabase.co", "clave", {
      auth: { persistSession: false },
      global: { fetch: fetchWithTimeout(100, hanging) },
    });

    const started = Date.now();
    const { error } = await client.rpc("crash_cashout", { p_user_id: 4, p_round_id: 36 });
    expect(error).not.toBeNull();
    const response = gameErrorResponse(dbError(error!, "crash_cashout"), "extension");
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: "SERVER_BUSY" });
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
