import { describe, expect, it } from "vitest";

import { abrirBonoSchema } from "./schemas";

describe("premio del «¿cuánto paga?» al abrirlo", () => {
  it("es opcional y va de 100 a 50.000 puntos enteros", () => {
    expect(abrirBonoSchema.parse({ titulo: "¿Cuánto paga?" }).premio).toBeUndefined();
    expect(abrirBonoSchema.parse({ titulo: "¿Cuánto paga?", premio: 5000 }).premio).toBe(5000);
    expect(abrirBonoSchema.safeParse({ titulo: "¿Cuánto paga?", premio: 50 }).success).toBe(false);
    expect(abrirBonoSchema.safeParse({ titulo: "¿Cuánto paga?", premio: 60_000 }).success).toBe(false);
    expect(abrirBonoSchema.safeParse({ titulo: "¿Cuánto paga?", premio: 1000.5 }).success).toBe(false);
  });
});
