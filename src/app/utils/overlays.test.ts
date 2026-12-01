import { describe, expect, it } from "vitest";

import type { ClassicPrediction } from "./classicPredictions";
import { betOverlay, bonusOverlay, shortCache } from "./overlays";

const classic = (extra: Partial<ClassicPrediction>): ClassicPrediction =>
  ({
    id: 7,
    title: "¿Cuánto sacamos?",
    options: [
      { text: "0 - 11.000", pool: 50, bettors: 1 },
      { text: "11.001 - 23.000", pool: 1747, bettors: 9 },
      { text: "23.001 - 35.000", pool: 17425, bettors: 12 },
    ],
    winnerIndex: null,
    slot: null,
    status: "open",
    votable: true,
    lockMode: "timer",
    locksAt: 1_800_000_000,
    ...extra,
  }) as ClassicPrediction;

describe("betOverlay", () => {
  it("sin predicción: nada", () => {
    expect(betOverlay(null)).toEqual({ estado: "nada" });
    expect(betOverlay(classic({ status: "cancelled" }))).toEqual({ estado: "nada" });
  });

  it("abierta: opciones con su letra, total, participantes y fin del temporizador", () => {
    expect(betOverlay(classic({}))).toEqual({
      estado: "abierta",
      titulo: "¿Cuánto sacamos?",
      termina_en: new Date(1_800_000_000 * 1000).toISOString(),
      participantes: 22,
      total: 19222,
      ganadora: null,
      opciones: [
        { letra: "A", texto: "0 - 11.000", puntos: 50 },
        { letra: "B", texto: "11.001 - 23.000", puntos: 1747 },
        { letra: "C", texto: "23.001 - 35.000", puntos: 17425 },
      ],
      slot: null,
    });
  });

  it("cerrada y con resultado", () => {
    expect(betOverlay(classic({ votable: false })).estado).toBe("cerrada");
    expect(betOverlay(classic({ votable: false })).termina_en).toBeNull();
    const done = betOverlay(classic({ status: "resolved", votable: false, winnerIndex: 2 }));
    expect([done.estado, done.ganadora]).toEqual(["resultado", "C"]);
  });
});

describe("bonusOverlay", () => {
  it("pasa los campos al formato del overlay, con el slot", () => {
    const overlay = bonusOverlay({
      id: 3,
      status: "resolved",
      question: "¿Cuánto paga el bono?",
      unit: "€",
      winnerPoints: 2500,
      votes: 47,
      median: 320,
      recent: [{ id: 9, name: "luciagg", number: 290 }],
      result: 287.5,
      winner: { name: "luciagg", number: 290 },
      closest: [{ name: "luciagg", number: 290 }, { name: "moromoro", number: 280 }],
      slot: { id: 1, name: "Gates of Olympus", provider: "Pragmatic Play", image: null, bet: 2 },
    });
    expect(overlay).toEqual({
      estado: "resultado",
      titulo: "¿Cuánto paga el bono?",
      unidad: "€",
      participantes: 47,
      premio: 2500,
      mediana: 320,
      ultimos: [{ id: 9, nombre: "luciagg", numero: 290 }],
      resultado: 287.5,
      ganador: { nombre: "luciagg", numero: 290 },
      cercanos: [{ nombre: "luciagg", numero: 290 }, { nombre: "moromoro", numero: 280 }],
      slot: { nombre: "Gates of Olympus", proveedor: "Pragmatic Play", imagen: "", apuesta: 2 },
    });
    expect(bonusOverlay(null)).toEqual({ estado: "nada" });
  });
});

describe("shortCache", () => {
  it("varias consultas seguidas hacen una sola lectura", async () => {
    let reads = 0;
    const load = shortCache(async () => ++reads, 1000);
    expect(await Promise.all([load(), load(), load()])).toEqual([1, 1, 1]);
    expect(await load()).toBe(1);
    expect(reads).toBe(1);
  });
});
