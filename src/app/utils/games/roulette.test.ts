import { describe, expect, it } from "vitest";

import { intBelow, newServerSeed } from "../fair/rng";
import { DEFAULT_GAMES_SETTINGS, gamesSettingsSchema } from "../settings/schema";

import { POCKETS, coverage, realRtp, roulettePayouts, settleBets } from "./roulette";

describe("ruleta", () => {
  it("cubre los números de una ruleta europea", () => {
    expect(coverage("rojo", 0)).toHaveLength(18);
    expect(coverage("negro", 0)).toHaveLength(18);
    expect(coverage("docena", 3)).toEqual(Array.from({ length: 12 }, (_, i) => i + 25));
    expect(coverage("columna", 1)).toContain(34);
    expect(coverage("pleno", 0)).toEqual([0]);
    expect(coverage("pleno", 37)).toBeNull();
    expect(coverage("docena", 4)).toBeNull();
    expect(coverage("caballo", 1720)).toEqual([17, 20]);
    expect(coverage("caballo", 1718)).toEqual([17, 18]);
    expect(coverage("caballo", 3)).toEqual([0, 3]);
    expect(coverage("caballo", 1819)).toBeNull(); // 18 y 19 no son vecinos en la mesa
    expect(coverage("caballo", 1721)).toBeNull();
    expect(coverage("caballo", 4)).toBeNull();
    expect(coverage("calle", 34)).toEqual([34, 35, 36]);
    expect(coverage("calle", 2)).toBeNull();
    expect(coverage("cuadro", 32)).toEqual([32, 33, 35, 36]);
    expect(coverage("cuadro", 3)).toBeNull();
    expect(coverage("cuadro", 34)).toBeNull();
    expect(coverage("seisena", 31)).toEqual([31, 32, 33, 34, 35, 36]);
    expect(coverage("seisena", 34)).toBeNull();
  });

  it("paga con el RTP por defecto (80 %) y con 90 %", () => {
    expect(roulettePayouts(DEFAULT_GAMES_SETTINGS.roulette.rtp)).toEqual({
      pleno: 29.6,
      caballo: 14.8,
      calle: 9.86,
      cuadro: 7.4,
      seisena: 4.93,
      docena: 2.46,
      columna: 2.46,
      sencilla: 1.64,
    });
    expect(roulettePayouts(0.9)).toMatchObject({ pleno: 33.3, docena: 2.77, columna: 2.77, sencilla: 1.85 });
    for (const n of [1, 2, 3, 4, 6, 12, 18]) expect(realRtp(n, 0.9)).toBeLessThanOrEqual(0.9 + 1e-12);
  });

  it("el 0 hace perder todas las apuestas exteriores", () => {
    const r = settleBets(
      [
        { type: "rojo", value: 0, amount: 100 },
        { type: "par", value: 0, amount: 100 },
        { type: "pleno", value: 0, amount: 10 },
      ],
      0,
      0.9
    );
    expect(r.totalBet).toBe(210);
    expect(r.totalPayout).toBe(333);
  });

  it("RTP simulado cerca del objetivo en todas las apuestas", () => {
    const seed = newServerSeed();
    const bets = [
      { type: "pleno" as const, value: 17, amount: 10 },
      { type: "rojo" as const, value: 0, amount: 10 },
      { type: "docena" as const, value: 2, amount: 10 },
      { type: "caballo" as const, value: 1417, amount: 10 },
      { type: "calle" as const, value: 7, amount: 10 },
      { type: "cuadro" as const, value: 20, amount: 10 },
      { type: "seisena" as const, value: 25, amount: 10 },
    ];
    const N = 200_000;
    let bet = 0;
    let paid = 0;
    for (let i = 0; i < N; i++) {
      const r = settleBets(bets, intBelow(POCKETS, seed, "test", i), 0.9);
      bet += r.totalBet;
      paid += r.totalPayout;
    }
    expect(paid / bet).toBeGreaterThan(0.87);
    expect(paid / bet).toBeLessThan(0.93);
  });

  it("los ajustes por defecto validan", () => {
    expect(gamesSettingsSchema.safeParse(DEFAULT_GAMES_SETTINGS).success).toBe(true);
    expect(DEFAULT_GAMES_SETTINGS.roulette).toMatchObject({ maxBet: 100, maxTotal: 500 });
    const bad = { ...DEFAULT_GAMES_SETTINGS, roulette: { ...DEFAULT_GAMES_SETTINGS.roulette, maxBet: 2000 } };
    expect(gamesSettingsSchema.safeParse(bad).success).toBe(false);
  });
});
