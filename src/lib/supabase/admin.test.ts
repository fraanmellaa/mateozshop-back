import { describe, expect, it } from "vitest";

import { SUPABASE_TIMEOUT_MS, fetchWithTimeout } from "./admin";

/** Un Supabase colgado: no contesta nunca, solo se rinde si le cortan. */
const hangingFetch: typeof fetch = (_input, init) =>
  new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
  });

describe("cliente de Supabase con tiempo máximo", () => {
  it("si Supabase no contesta, la llamada se corta sola (no se queda colgada)", async () => {
    const started = Date.now();
    const error = await fetchWithTimeout(80, hangingFetch)("https://x.supabase.co/rest/v1/users").catch((e) => e);
    expect(error).toBeInstanceOf(Error);
    expect(["TimeoutError", "AbortError"]).toContain(error.name);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("respeta también el corte de quien llama, si es antes", async () => {
    const controller = new AbortController();
    const pending = fetchWithTimeout(10_000, hangingFetch)("https://x", { signal: controller.signal }).catch((e) => e);
    controller.abort();
    expect((await pending).name).toBe("AbortError");
  });

  it("si contesta a tiempo, pasa la respuesta tal cual", async () => {
    const ok: typeof fetch = async () => new Response("{}", { status: 200 });
    expect((await fetchWithTimeout(1000, ok)("https://x")).status).toBe(200);
  });

  it("el tope de producción es corto (15 s), no los minutos que se vieron hoy", () => {
    expect(SUPABASE_TIMEOUT_MS).toBeLessThanOrEqual(15_000);
  });
});
