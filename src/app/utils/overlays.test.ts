import { describe, expect, it } from "vitest";

import type { ClassicPrediction } from "./classicPredictions";
import { betEvent, betOverlay, bonusEvent, bonusOverlay, shortCache } from "./overlays";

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
      id: 7,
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
      ultimas: [],
      slot: null,
    });
  });

  it("últimas jugadas: nombre, origen, letra y puntos, de la más nueva a la más vieja", () => {
    const overlay = betOverlay(
      classic({
        recentBets: [
          { id: 12, name: "pepe", origin: "discord", option: 2, amount: 1000 },
          { id: 11, name: "ana_kick", origin: "kick", option: 0, amount: 500 },
        ],
      })
    );
    expect(overlay.ultimas).toEqual([
      { id: 12, nombre: "pepe", origen: "discord", letra: "C", puntos: 1000 },
      { id: 11, nombre: "ana_kick", origen: "kick", letra: "A", puntos: 500 },
    ]);
  });

  it("en los eventos de Discord, la anulada se avisa como anulada", () => {
    expect(betEvent(classic({ status: "cancelled" }))).toEqual({ estado: "anulada", id: 7, titulo: "¿Cuánto sacamos?" });
    expect(betEvent(classic({})).estado).toBe("abierta");
  });

  it("cerrada y con resultado", () => {
    expect(betOverlay(classic({ votable: false })).estado).toBe("cerrada");
    expect(betOverlay(classic({ votable: false })).termina_en).toBeNull();
    const done = betOverlay(classic({ status: "resolved", votable: false, winnerIndex: 2 }));
    expect([done.estado, done.ganadora]).toEqual(["resultado", "C"]);
  });
});

describe("bonusOverlay", () => {
  const bonus = {
    id: 3,
    status: "resolved" as const,
    question: "¿Cuánto paga el bono?",
    unit: "€" as const,
    winnerPoints: 2500,
    closesAt: 1_800_000_000,
    votes: 47,
    median: 320,
    recent: [{ id: 9, name: "luciagg", number: 290, origin: "twitch" as const }],
    result: 287.5,
    winner: { name: "luciagg", number: 290, origin: "twitch" as const },
    closest: [
      { name: "luciagg", number: 290, origin: "twitch" as const },
      { name: "moromoro", number: 280, origin: "web" as const },
    ],
    slot: { id: 1, name: "Gates of Olympus", provider: "Pragmatic Play", image: null, bet: 2 },
  };

  it("pasa los campos al formato del overlay, con el slot y el origen de cada voto", () => {
    expect(bonusOverlay(bonus)).toEqual({
      estado: "resultado",
      id: 3,
      titulo: "¿Cuánto paga el bono?",
      unidad: "€",
      termina_en: null,
      participantes: 47,
      premio: 2500,
      mediana: 320,
      ultimos: [{ id: 9, nombre: "luciagg", numero: 290, origen: "twitch" }],
      resultado: 287.5,
      ganador: { nombre: "luciagg", numero: 290 },
      cercanos: [{ nombre: "luciagg", numero: 290 }, { nombre: "moromoro", numero: 280 }],
      slot: { nombre: "Gates of Olympus", proveedor: "Pragmatic Play", imagen: "", apuesta: 2 },
      apuesta: 2,
      empate: null,
    });
    expect(bonusOverlay(null)).toEqual({ estado: "nada" });
  });

  it("sin slot, la apuesta sale igual (fuera del slot)", () => {
    const view = bonusOverlay({ ...bonus, slot: null, bet: 2 } as never);
    expect(view.slot).toBeNull();
    expect(view.apuesta).toBe(2);
  });

  it("con empate pasa la lista de empatados y quién ganó el sorteo", () => {
    const tied = [
      { name: "luciagg", number: 280, origin: "twitch", avatar: null, winner: false },
      { name: "eldani_09", number: 320, origin: "kick", avatar: "https://cdn.x/a.png", winner: true },
    ];
    expect(bonusOverlay({ ...bonus, tied } as never).empate).toEqual([
      { nombre: "luciagg", numero: 280, origen: "twitch", avatar: null, gana: false },
      { nombre: "eldani_09", numero: 320, origen: "kick", avatar: "https://cdn.x/a.png", gana: true },
    ]);
  });

  it("abierta con tiempo para votar: dice cuándo termina", () => {
    const open = bonusOverlay({ ...bonus, status: "open", result: null, winner: null, closest: [] });
    expect([open.estado, open.termina_en]).toEqual(["abierta", new Date(1_800_000_000 * 1000).toISOString()]);
    expect(bonusOverlay({ ...bonus, status: "open", closesAt: null }).termina_en).toBeNull();
    expect(bonusOverlay({ ...bonus, status: "closed" }).termina_en).toBeNull();
  });

  it("en los eventos de Discord, la anulada se avisa como anulada", () => {
    expect(bonusOverlay({ ...bonus, status: "cancelled" })).toEqual({ estado: "nada" });
    expect(bonusEvent({ ...bonus, status: "cancelled" })).toEqual({ estado: "anulada", id: 3, titulo: "¿Cuánto paga el bono?" });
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
