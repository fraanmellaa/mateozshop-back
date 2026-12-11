import { assertAdult } from "@/app/utils/accounts/adult";
import { fairHistory, fairReserve, fairRotate, fairSetClientSeed, fairState } from "@/app/utils/fair";
import { intBelow } from "@/app/utils/fair/rng";
import { getGamesSettings } from "@/app/utils/settings";
import {
  GamesSettings,
  effectiveMaxBet,
  plinkoTable,
} from "@/app/utils/settings/schema";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

import { CRASH_GROWTH_PER_SEC } from "./crash";
import { crashSettleIfDue } from "./crashRound";
import { GameError, dbError } from "./errors";
import { currentMinesRound, hasActiveMinesRound, publicMinesConfig } from "./minesRounds";
import { playMany } from "./plinko";
import { POCKETS, ROULETTE_BET_TYPES, RouletteBet, coverage, roulettePayouts, settleBets } from "./roulette";
import { PLINKO_LEVEL_IDS, PlinkoLevelId } from "./table";

/**
 * Motor único de Crash, Plinko y Ruleta (solo se juega desde la extensión). Sin tope
 * diario: los límites son la apuesta mínima y máxima, el multiplicador máximo,
 * el +18, el baneo y el saldo.
 *
 * Plinko: validar → reservar nonces (`fairReserve`, atómico) → calcular en
 * memoria → liquidar TODO en una función SQL atómica (`games_settle`).
 * Crash: ronda compartida por todos, en `crashRound.ts` (razonamiento en `crash.ts`).
 * La semilla secreta de servidor solo vive aquí, en memoria, y nunca sale en
 * una respuesta; el punto de explosión tampoco mientras la ronda esté activa.
 */

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await getSupabaseAdmin().rpc(fn, args);
  if (error) throw dbError(error, fn);
  return data as T;
}

type Player = {
  id: number;
  isBanned: boolean;
  adultConfirmedAt: number | null;
  points: number;
};

async function loadPlayer(userId: number): Promise<Player> {
  const { data, error } = await getSupabaseAdmin()
    .from("users")
    .select("id, is_banned, adult_confirmed_at, total_points, used_points")
    .eq("id", userId)
    .limit(1);
  if (error) throw error;
  const row = data?.[0];
  if (!row) throw new GameError("USER_NOT_FOUND", 404);
  return {
    id: row.id,
    isBanned: Boolean(row.is_banned),
    adultConfirmedAt: row.adult_confirmed_at ?? null,
    points: Number(row.total_points || 0) - Number(row.used_points || 0),
  };
}

/** Comprobaciones previas a reservar nonce. La liquidación las repite bajo bloqueo. */
async function precheck(userId: number, totalBet: number) {
  const player = await loadPlayer(userId);
  if (player.isBanned) throw new GameError("USER_BANNED", 403);
  assertAdult({ adult_confirmed_at: player.adultConfirmedAt });
  if (player.points < totalBet) throw new GameError("INSUFFICIENT_POINTS", 400);
}

type RoundInput = { bet: number; payout: number; nonce: number; result: Record<string, unknown> };
type Settled = { balance: number; round_ids: string[] };

function settlePlinko(
  userId: number,
  reservation: { server_seed_hash: string; client_seed: string; nonce_start: number },
  rounds: RoundInput[],
  game: "plinko" | "roulette" = "plinko"
) {
  return rpc<Settled>("games_settle", {
    p_user_id: userId,
    p_game: game,
    // Único por reserva de nonces: reintentar la misma liquidación no cobra dos veces.
    p_request_id: `${userId}:${reservation.server_seed_hash.slice(0, 16)}:${reservation.nonce_start}`,
    p_server_seed_hash: reservation.server_seed_hash,
    p_client_seed: reservation.client_seed,
    p_rounds: rounds,
  });
}

const nextFair = (r: { server_seed_hash: string; client_seed: string }, nonce: number) => ({
  server_seed_hash: r.server_seed_hash,
  client_seed: r.client_seed,
  nonce,
});

/** Datos públicos de los juegos (sin semillas ni nada secreto). */
export function publicGamesConfig(settings: GamesSettings) {
  const levels = {} as Record<PlinkoLevelId, { table: number[]; rtp: number; maxBet: number }>;
  for (const id of PLINKO_LEVEL_IDS) {
    const { table, rtp } = plinkoTable(settings, id);
    levels[id] = { table, rtp, maxBet: effectiveMaxBet(settings.plinko, id) };
  }
  return {
    crash: {
      minBet: settings.crash.minBet,
      maxBet: settings.crash.maxBet,
      maxMult: settings.crash.maxMult,
      rtp: settings.crash.rtp,
      // k de la curva m(t) = e^(k·t); cada ronda lleva además la suya.
      growth: CRASH_GROWTH_PER_SEC,
    },
    plinko: {
      minBet: settings.plinko.minBet,
      maxBet: settings.plinko.maxBet,
      maxBalls: settings.plinko.maxBalls,
      levels,
    },
    mines: publicMinesConfig(settings),
    roulette: {
      minBet: settings.roulette.minBet,
      maxBet: settings.roulette.maxBet, // por casilla
      maxTotal: settings.roulette.maxTotal, // por tirada
      maxBets: ROULETTE_MAX_BETS,
      // Lo que paga cada apuesta (apuesta incluida), para la mesa.
      payouts: roulettePayouts(settings.roulette.rtp),
    },
  };
}

export async function getGamesState(userId: number) {
  const settings = await getGamesSettings();
  // Primero el ciclo de Crash: si la ronda ya explotó se liquida aquí y el saldo ya lo refleja.
  await crashSettleIfDue();
  const [player, fair] = await Promise.all([loadPlayer(userId), fairState(userId)]);
  return {
    points: player.points,
    fair,
    limits: { maxBalls: settings.plinko.maxBalls },
    // Partida de Buscaminas en curso (sin las minas) para retomarla; null si no hay.
    minesRound: await currentMinesRound(userId),
    ...publicGamesConfig(settings),
  };
}

function checkBet(bet: unknown, min: number, max: number): number {
  if (typeof bet !== "number" || !Number.isSafeInteger(bet) || bet < min || bet > max) {
    throw new GameError("BET_OUT_OF_RANGE", 400, { min, max });
  }
  return bet;
}

export async function playPlinkoRounds(
  userId: number,
  input: { bet: unknown; risk: unknown; count?: unknown }
) {
  const settings = await getGamesSettings();
  const cfg = settings.plinko;

  if (typeof input.risk !== "string" || !(PLINKO_LEVEL_IDS as readonly string[]).includes(input.risk)) {
    throw new GameError("INVALID_RISK", 400);
  }
  const risk = input.risk as PlinkoLevelId;
  const maxBet = effectiveMaxBet(cfg, risk);
  const bet = checkBet(input.bet, cfg.minBet, maxBet);

  const count = input.count === undefined ? 1 : input.count;
  if (typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > cfg.maxBalls) {
    throw new GameError("INVALID_COUNT", 400, { min: 1, max: cfg.maxBalls });
  }

  await precheck(userId, bet * count);

  const { table } = plinkoTable(settings, risk);
  const reservation = await fairReserve(userId, count);
  const played = playMany({
    bet,
    table,
    count,
    serverSeed: reservation.server_seed,
    clientSeed: reservation.client_seed,
    nonceStart: reservation.nonce_start,
    maxBalls: cfg.maxBalls,
  });

  const settled = await settlePlinko(
    userId,
    reservation,
    played.balls.map((b, i) => ({
      bet,
      payout: b.payout,
      nonce: reservation.nonce_start + i,
      result: { risk, path: b.path, slot: b.slot, mult: b.mult },
    }))
  );

  return {
    balls: played.balls.map((b) => ({ path: b.path, slot: b.slot, mult: b.mult, payout: b.payout })),
    totalBet: played.totalBet,
    totalPayout: played.totalPayout,
    points: settled.balance,
    nonceStart: reservation.nonce_start,
    fair: nextFair(reservation, played.nextNonce),
  };
}

/** Casillas con fichas como mucho en una tirada (plenos, caballos, calles… y exteriores). */
export const ROULETTE_MAX_BETS = 150;

function checkRouletteBets(input: unknown, maxPerBet: number): RouletteBet[] {
  if (!Array.isArray(input) || input.length < 1 || input.length > ROULETTE_MAX_BETS) {
    throw new GameError("INVALID_BETS", 400, { max: ROULETTE_MAX_BETS });
  }
  const seen = new Set<string>();
  return input.map((raw) => {
    const b = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
    const type = b.type;
    const value = b.value === undefined || b.value === null ? 0 : b.value;
    const amount = b.amount;
    if (
      typeof type !== "string" ||
      !(ROULETTE_BET_TYPES as readonly string[]).includes(type) ||
      !coverage(type, value) ||
      typeof amount !== "number" ||
      !Number.isSafeInteger(amount) ||
      amount < 1
    ) {
      throw new GameError("INVALID_BETS", 400, { max: ROULETTE_MAX_BETS });
    }
    // La misma casilla dos veces se junta en el cliente: aquí se rechaza.
    if (amount > maxPerBet) throw new GameError("BET_OUT_OF_RANGE", 400, { min: 1, max: maxPerBet });
    const key = `${type}:${value}`;
    if (seen.has(key)) throw new GameError("INVALID_BETS", 400, { max: ROULETTE_MAX_BETS });
    seen.add(key);
    return { type: type as RouletteBet["type"], value: value as number, amount };
  });
}

/**
 * Ruleta: una tirada con todas las fichas puestas. Máximo `maxBet` por casilla;
 * el total de fichas va de `minBet` a `maxTotal`. Mismo camino que Plinko: reservar nonce → número
 * con las semillas → liquidar en `games_settle` (una fila, game = 'roulette').
 */
export async function playRouletteSpin(userId: number, input: { bets: unknown }) {
  const settings = await getGamesSettings();
  const cfg = settings.roulette;
  const bets = checkRouletteBets(input.bets, cfg.maxBet);
  const total = bets.reduce((sum, b) => sum + b.amount, 0);
  checkBet(total, cfg.minBet, cfg.maxTotal);

  await precheck(userId, total);

  const reservation = await fairReserve(userId, 1);
  const number = intBelow(POCKETS, reservation.server_seed, reservation.client_seed, reservation.nonce_start);
  const played = settleBets(bets, number, cfg.rtp);

  const settled = await settlePlinko(
    userId,
    reservation,
    [
      {
        bet: played.totalBet,
        payout: played.totalPayout,
        nonce: reservation.nonce_start,
        result: { number, bets: played.lines },
      },
    ],
    "roulette"
  );

  return {
    number,
    bets: played.lines,
    totalBet: played.totalBet,
    totalPayout: played.totalPayout,
    points: settled.balance,
    nonce: reservation.nonce_start,
    fair: nextFair(reservation, reservation.nonce_start + 1),
  };
}

const CLIENT_SEED = /^[A-Za-z0-9_-]{1,64}$/;

function checkClientSeed(seed: unknown): string {
  if (typeof seed !== "string" || !CLIENT_SEED.test(seed)) {
    throw new GameError("INVALID_CLIENT_SEED", 400);
  }
  return seed;
}

async function fairCall<T>(fn: string, call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof Error && error.message === "INVALID_CLIENT_SEED") {
      throw new GameError("INVALID_CLIENT_SEED", 400);
    }
    // No se rota (= revela) la semilla con una partida en curso que dependa de ella.
    if (error instanceof Error && error.message === "ROUND_ACTIVE") {
      throw new GameError("ROUND_ACTIVE", 409);
    }
    console.error(`${fn} failed:`, error instanceof Error ? error.message : "unknown");
    throw error;
  }
}

export async function setClientSeed(userId: number, clientSeed: unknown) {
  const seed = checkClientSeed(clientSeed);
  return { fair: await fairCall("fair_set_client_seed", () => fairSetClientSeed(userId, seed)) };
}

/** Rota la semilla de servidor: revela la anterior (para verificar) y empieza otra. */
export async function rotateSeed(userId: number, clientSeed: unknown) {
  const seed = clientSeed === undefined || clientSeed === null ? undefined : checkClientSeed(clientSeed);
  // Tampoco con una partida de Buscaminas activa: revelaría sus minas (0030).
  if (await hasActiveMinesRound(userId)) throw new GameError("ROUND_ACTIVE", 409, { game: "mines" });
  const result = await fairCall("fair_rotate", () => fairRotate(userId, seed));
  return { revealed: result.revealed, fair: result.current };
}

export async function getSeedHistory(userId: number) {
  return { seeds: await fairHistory(userId, 20) };
}

export async function getRoundHistory(userId: number) {
  const { data, error } = await getSupabaseAdmin()
    .from("game_rounds")
    .select("id, game, bet, payout, nonce, client_seed, server_seed_hash, result, created_at")
    .eq("user_id", userId)
    .in("game", ["crash", "plinko", "mines", "roulette"])
    // Solo rondas liquidadas (las de Crash son las antiguas, de antes de la ronda compartida).
    .in("status", ["won", "lost"])
    .not("nonce", "is", null)
    .order("created_at", { ascending: false })
    .order("nonce", { ascending: false })
    .limit(50);
  if (error) throw error;
  return { rounds: data ?? [] };
}
