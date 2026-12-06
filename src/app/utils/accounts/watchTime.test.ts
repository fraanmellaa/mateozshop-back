import { beforeEach, describe, expect, it, vi } from "vitest";

// Tablas falsas: minutos por día de cada usuario y los ajustes guardados.
const db = vi.hoisted(() => ({
  days: [] as Array<{ user_id: number; minutes: number }>,
  settings: null as Record<string, unknown> | null,
  fail: false,
  reads: 0,
}));

vi.mock("@/lib/supabase/admin", () => ({
  getSupabaseAdmin: () => ({
    from: (table: string) => {
      const filters: Record<string, unknown> = {};
      const q = {
        select: () => q,
        eq: (col: string, val: unknown) => ((filters[col] = val), q),
        order: () => q,
        limit: async () => {
          if (db.fail) return { data: null, error: { message: "caído" } };
          if (table === "app_settings") return { data: db.settings ? [{ value: db.settings }] : [], error: null };
          db.reads++;
          return { data: db.days.filter((d) => d.user_id === filters.user_id), error: null };
        },
      };
      return q;
    },
  }),
}));

import { getMinWatchMinutes, missingWatchMinutes, resetWatchTimeCache, watchRequirement } from "./watchTime";
import { voteRefusal } from "@/app/utils/predictionRefusals";
import { StreamPredictionError } from "@/app/utils/streamPredictions";

beforeEach(() => {
  db.days = [];
  db.settings = null;
  db.fail = false;
  db.reads = 0;
  resetWatchTimeCache();
});

describe("minutos vistos para votar y apostar (multicuentas)", () => {
  it("suma los minutos de todos los días y exige el mínimo", async () => {
    db.days = [
      { user_id: 1, minutes: 30 },
      { user_id: 1, minutes: 25 },
      { user_id: 2, minutes: 500 },
    ];
    expect(await missingWatchMinutes(1, 60)).toBe(60);
    db.days.push({ user_id: 1, minutes: 5 });
    expect(await missingWatchMinutes(1, 60)).toBeNull();
    expect(await missingWatchMinutes(2, 60)).toBeNull();
  });

  it("una cuenta que ya llega no vuelve a preguntar a la BD", async () => {
    db.days = [{ user_id: 1, minutes: 90 }];
    await missingWatchMinutes(1, 60);
    await missingWatchMinutes(1, 60);
    expect(db.reads).toBe(1);
  });

  it("0 lo desactiva y un fallo de la BD deja pasar", async () => {
    expect(await missingWatchMinutes(1, 0)).toBeNull();
    db.fail = true;
    expect(await missingWatchMinutes(1, 60)).toBeNull();
  });

  it("el mínimo sale del ajuste del admin (15 por defecto)", async () => {
    expect(await getMinWatchMinutes()).toBe(15);
    resetWatchTimeCache();
    db.settings = { winnerPoints: 2500, maxPerStream: 2, minWatchMinutes: 120 };
    expect(await getMinWatchMinutes()).toBe(120);
    db.days = [{ user_id: 1, minutes: 100 }];
    expect(await watchRequirement(1)).toBe(120);
  });

  it("el rechazo dice cuántos minutos hacen falta", () => {
    expect(voteRefusal(new StreamPredictionError("MIN_WATCH", 403, { minutes: 60 }))).toEqual({
      motivo: "MINUTOS",
      mensaje: "necesitas haber visto 60 min de directo en total, sumando todos los directos (una vez cumplidos, ya vale para siempre)",
      status: 403,
    });
  });
});
