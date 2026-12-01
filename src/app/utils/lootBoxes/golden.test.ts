import { describe, expect, it } from "vitest";

import { createKnifeSchema, drawKnife, knifeLabel } from "./golden";
import { assertPrizeShape } from "./rules";

describe("Dorados", () => {
  const knives = [
    { id: 1, weight: 99.9998 },
    { id: 2, weight: 0.0001 },
    { id: 3, weight: 0.0001 },
  ];

  it("sortea por peso con el generador de la caja (cursor 2)", () => {
    const at = (u: number) => drawKnife(knives, (cursor) => (cursor === 2 ? u : 0.5))?.id;
    expect(at(0)).toBe(1);
    expect(at(0.999)).toBe(1);
    expect(at(0.9999985)).toBe(2);
    expect(at(0.9999999)).toBe(3);
    expect(drawKnife([], () => 0)).toBeNull();
  });

  it("el peso tiene que ser mayor que 0 (aunque sea muy pequeño)", () => {
    const base = { name: "Karambit", weight: 0.0001 };
    expect(createKnifeSchema.safeParse(base).success).toBe(true);
    expect(createKnifeSchema.safeParse({ ...base, weight: 0 }).success).toBe(false);
    expect(createKnifeSchema.safeParse({ ...base, strip_weight: 0 }).success).toBe(false);
  });

  it("nombre completo y reglas del premio dorado", () => {
    expect(knifeLabel({ name: "Karambit", finish: "Doppler", wear: "Casi nuevo" })).toBe("Karambit | Doppler (Casi nuevo)");
    const golden = { rarity: "legendary" as const, kind: "item" as const, points: null, stock: null, fallback_points: null, golden: true };
    expect(() => assertPrizeShape(golden)).not.toThrow();
    expect(() => assertPrizeShape({ ...golden, rarity: "epic" })).toThrow(/Legendario/);
    expect(() => assertPrizeShape({ ...golden, stock: 3, fallback_points: 10 })).toThrow(/sin stock/);
  });
});
