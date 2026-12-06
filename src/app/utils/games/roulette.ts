/**
 * Ruleta de un solo cero (0–36). Puro: sin BD ni `crypto` (lo usa también el
 * panel). El número lo saca el motor con `intBelow(37, …)` de fair/rng.
 *
 * Una tirada = un número con la semilla de servidor, la de cliente y el nonce
 * (como Plinko y Buscaminas). Las fichas de la tirada pueden ir a varias
 * apuestas a la vez. Cada apuesta paga RTP × 37 / (números que cubre), en
 * céntimos y truncado: así ninguna apuesta devuelve más que el RTP. El 0 no lo
 * cubre ninguna apuesta exterior.
 */

export const POCKETS = 37;

export const RED_NUMBERS = [1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36] as const;
const RED = new Set<number>(RED_NUMBERS);

export const ROULETTE_BET_TYPES = [
  "pleno", // un número (value 0–36)
  "rojo",
  "negro",
  "par",
  "impar",
  "bajo", // 1–18
  "alto", // 19–36
  "docena", // value 1–3
  "columna", // value 1–3
] as const;
export type RouletteBetType = (typeof ROULETTE_BET_TYPES)[number];

export type RouletteBet = { type: RouletteBetType; value: number; amount: number };

export function colorOf(n: number): "verde" | "rojo" | "negro" {
  return n === 0 ? "verde" : RED.has(n) ? "rojo" : "negro";
}

/** Números que cubre una apuesta; null si la apuesta no es válida. */
export function coverage(type: string, value: unknown): number[] | null {
  const all = Array.from({ length: 36 }, (_, i) => i + 1);
  const v = typeof value === "number" && Number.isInteger(value) ? value : null;
  switch (type) {
    case "pleno":
      return v !== null && v >= 0 && v <= 36 ? [v] : null;
    case "rojo":
      return all.filter((n) => RED.has(n));
    case "negro":
      return all.filter((n) => !RED.has(n));
    case "par":
      return all.filter((n) => n % 2 === 0);
    case "impar":
      return all.filter((n) => n % 2 === 1);
    case "bajo":
      return all.filter((n) => n <= 18);
    case "alto":
      return all.filter((n) => n >= 19);
    case "docena":
      return v !== null && v >= 1 && v <= 3 ? all.filter((n) => Math.ceil(n / 12) === v) : null;
    case "columna":
      return v !== null && v >= 1 && v <= 3 ? all.filter((n) => ((n - 1) % 3) + 1 === v) : null;
    default:
      return null;
  }
}

/** Pago total (apuesta incluida) en céntimos de multiplicador para una apuesta que cubre `covered` números. */
export function payoutCents(covered: number, rtp: number): number {
  return Math.floor((rtp * POCKETS * 100) / covered + 1e-9);
}

/** Multiplicadores públicos (apuesta incluida) para enseñarlos en la mesa. */
export function roulettePayouts(rtp: number) {
  return {
    pleno: payoutCents(1, rtp) / 100,
    docena: payoutCents(12, rtp) / 100,
    columna: payoutCents(12, rtp) / 100,
    sencilla: payoutCents(18, rtp) / 100, // rojo, negro, par, impar, bajo, alto
  };
}

/** RTP real de una apuesta (por los truncados queda igual o por debajo del objetivo). */
export function realRtp(covered: number, rtp: number): number {
  return (payoutCents(covered, rtp) / 100) * (covered / POCKETS);
}

/** Liquida en memoria las apuestas de una tirada con el número que ha salido. */
export function settleBets(bets: RouletteBet[], number: number, rtp: number) {
  let totalBet = 0;
  let totalPayout = 0;
  const lines = bets.map((b) => {
    const covered = coverage(b.type, b.value);
    if (!covered) throw new Error("Apuesta de ruleta no válida");
    const win = covered.includes(number);
    const payout = win ? Math.floor((b.amount * payoutCents(covered.length, rtp)) / 100) : 0;
    totalBet += b.amount;
    totalPayout += payout;
    return { type: b.type, value: b.value, amount: b.amount, payout };
  });
  return { lines, totalBet, totalPayout };
}
