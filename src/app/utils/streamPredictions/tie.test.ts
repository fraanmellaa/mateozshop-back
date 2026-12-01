import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdmin: () => ({}) }));

import { bonusNotice } from "@/app/utils/chat/eventTexts";

import { type StreamOverlayPrediction, TIE_REVEAL_SECONDS, hideTieWinner, tieStillSpinning } from "./index";

const NOW = 1_800_000_000;
const resolved = (extra: Partial<StreamOverlayPrediction> = {}): StreamOverlayPrediction => ({
  id: 3,
  status: "resolved",
  question: "¿Cuánto paga?",
  unit: "€",
  winnerPoints: 1000,
  closesAt: null,
  votes: 3,
  median: 320,
  recent: [],
  result: 300,
  winner: { name: "pepe", number: 320, origin: "twitch" },
  closest: [{ name: "pepe", number: 320, origin: "twitch" }],
  slot: null,
  resolvedAt: NOW,
  tied: [
    { name: "ana", number: 280, origin: "kick", avatar: null, winner: false },
    { name: "pepe", number: 320, origin: "twitch", avatar: "https://cdn/pepe.png", winner: true },
  ],
  ...extra,
});

describe("empate en «¿cuánto paga?»", () => {
  it("mientras gira la ruleta nadie más enseña el ganador; después sí", () => {
    expect(tieStillSpinning(resolved(), NOW + 2)).toBe(true);
    expect(tieStillSpinning(resolved(), NOW + TIE_REVEAL_SECONDS)).toBe(false);
    expect(tieStillSpinning(resolved({ tied: null }), NOW + 1)).toBe(false);
  });

  it("hideTieWinner la deja como «cerrada» sin ganador mientras gira", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW * 1000 + 1000);
    expect(hideTieWinner(resolved())).toMatchObject({ status: "closed", winner: null, result: null, tied: null });
    vi.setSystemTime((NOW + 30) * 1000);
    expect(hideTieWinner(resolved())?.status).toBe("resolved");
    vi.useRealTimers();
  });

  it("el chat dice el empate y que el ganador salió por sorteo", () => {
    expect(bonusNotice(resolved(), "kick", NOW + 10).texto).toBe(
      "🎲 ¡EMPATE! El bono ha pagado 300€. Empate entre @ana (280€) y @pepe (320€): gana @pepe por sorteo y se lleva 1.000 pts."
    );
    const same = resolved({
      tied: [
        { name: "ana", number: 300, origin: "kick", avatar: null, winner: false },
        { name: "pepe", number: 300, origin: "twitch", avatar: null, winner: true },
      ],
      winner: { name: "pepe", number: 300, origin: "twitch" },
    });
    expect(bonusNotice(same, "twitch", NOW + 10).texto).toBe(
      "🎲 ¡EMPATE! El bono ha pagado 300€. Empate entre @ana y @pepe con 300€ ¡CLAVADO! 🎯: gana @pepe por sorteo y se lleva 1.000 pts."
    );
  });
});
