import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdmin: () => ({}) }));

import { lastClassic } from "./directo";

const item = (title: string, createdAt: number, extra: Partial<{ lockMode: string; locksAt: number | null }> = {}) => ({
  title,
  createdAt,
  lockMode: "manual",
  locksAt: null,
  options: [{ text: "Sí" }, { text: "No" }],
  ...extra,
});

describe("Repetir la última predicción con puntos", () => {
  it("sin ninguna anterior no hay nada que repetir", () => {
    expect(lastClassic([])).toBeNull();
  });

  it("toma la más reciente (esté como esté), con sus opciones y su tiempo", () => {
    expect(
      lastClassic([
        item("Devuelve el bono Le Bandit", 1000),
        item("Devuelve el bono Gates", 3000, { lockMode: "timer", locksAt: 3120 }),
        item("Otra vieja", 2000),
      ])
    ).toEqual({ titulo: "Devuelve el bono Gates", opciones: ["Sí", "No"], segundos: 120 });
    expect(lastClassic([item("Hasta que la cierre", 10)])?.segundos).toBeNull();
  });
});
