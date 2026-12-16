import { describe, expect, it } from "vitest";

import { effectiveMaxBet, gamesSettingsSchema, plinkoTable, DEFAULT_GAMES_SETTINGS } from "./schema";
import { PLINKO_LEVEL_IDS } from "../games/table";

// Los valores por defecto se usan si la fila de ajustes falla: tienen que ser
// los de producción (05/12/2026), nunca los antiguos de 2.000 y 1.000x.
describe("ajustes por defecto de los juegos", () => {
  it("son válidos y no pasan de 100 de apuesta, 100x ni 80 % de RTP", () => {
    expect(gamesSettingsSchema.safeParse(DEFAULT_GAMES_SETTINGS).success).toBe(true);
    const s = DEFAULT_GAMES_SETTINGS;
    for (const game of [s.crash, s.mines]) {
      expect(game.maxBet).toBeLessThanOrEqual(100);
      expect(game.maxMult).toBeLessThanOrEqual(100);
      expect(game.rtp).toBeLessThanOrEqual(0.8);
    }
    expect(s.roulette.rtp).toBeLessThanOrEqual(0.8);
    expect(s.plinko.maxBalls).toBeLessThanOrEqual(10);
    for (const id of PLINKO_LEVEL_IDS) {
      expect(effectiveMaxBet(s.plinko, id)).toBeLessThanOrEqual(100);
      expect(plinkoTable(s, id).rtp).toBeLessThanOrEqual(0.8 + 1e-6);
    }
  });
});
