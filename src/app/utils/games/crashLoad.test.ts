import { describe, expect, it, vi } from "vitest";

// Simulación de carga del Crash compartido: muchos jugadores sondeando a la vez
// (como en el lanzamiento, ×1, ×3 y ×10). Cuenta cuántas consultas llegarían a la
// base de datos. Nunca toca la base de datos real.
const db = vi.hoisted(() => ({ ticks: 0, bets: 0, slowMs: 0 }));

vi.mock("@/lib/supabase/admin", () => ({
  getSupabaseAdmin: () => ({
    rpc: async (fn: string) => {
      if (fn !== "crash_tick") return { data: null, error: null };
      db.ticks += 1;
      if (db.slowMs) await new Promise((resolve) => setTimeout(resolve, db.slowMs));
      return {
        data: {
          now_ms: Date.now(),
          round: { id: 7, phase: "flying", server_seed_hash: "h", starts_at_ms: Date.now() - 1000, growth: 0.06, rtp: 0.97, max_mult: 1000 },
          players: [],
          players_count: 0,
          players_total: 0,
          history: [],
          next_id: null,
          next_at_ms: null,
        },
        error: null,
      };
    },
    from: () => {
      db.bets += 1;
      const chain = { select: () => chain, eq: () => chain, limit: async () => ({ data: [], error: null }) };
      return chain;
    },
  }),
}));
vi.mock("@/app/utils/settings", () => ({ getGamesSettings: async () => ({ crash: { rtp: 0.97, maxMult: 1000 } }) }));

const { getCrashRound } = await import("./crashRound");

/** `users` jugadores sondeando cada 500 ms durante `seconds` segundos. */
async function simulate(users: number, seconds: number) {
  db.ticks = 0;
  const started = Date.now();
  let requests = 0;
  let slowest = 0;
  while (Date.now() - started < seconds * 1000) {
    const wave = Array.from({ length: users }, async (_, i) => {
      const t = Date.now();
      await getCrashRound(i + 1, 1000);
      slowest = Math.max(slowest, Date.now() - t);
      requests += 1;
    });
    await Promise.all(wave);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return { requests, ticks: db.ticks, slowest };
}

describe("carga del Crash: N jugadores sondeando = pocas consultas a la base de datos", () => {
  for (const users of [80, 250, 800]) {
    it(`${users} jugadores durante 3 s`, async () => {
      const { requests, ticks } = await simulate(users, 3);
      // Cada instancia del servidor pide el estado como mucho cada 250 ms, juegue quien juegue.
      expect(requests).toBeGreaterThanOrEqual(users * 5);
      expect(ticks).toBeLessThanOrEqual(Math.ceil(3000 / 250) + 2);
    });
  }

  it("con la base de datos lenta (2 s por consulta), 800 jugadores no generan 800 consultas: esperan a la misma", async () => {
    db.slowMs = 2000;
    db.ticks = 0;
    const t = Date.now();
    await Promise.all(Array.from({ length: 800 }, (_, i) => getCrashRound(i + 1, 1000)));
    expect(db.ticks).toBe(1);
    expect(Date.now() - t).toBeLessThan(3000);
    db.slowMs = 0;
  });
});
