import { beforeEach, describe, expect, it } from "vitest";

import { memoryDb, migration } from "./helpers";

// Lo mínimo de las migraciones anteriores que usa la 0029: usuarios con saldo,
// libro de puntos con clave de idempotencia, reinicios mensuales y las rondas
// de juego antiguas (la 0029 las limpia al aplicarse).
const BASE = `
CREATE TABLE users (
  id integer PRIMARY KEY, is_banned boolean DEFAULT false,
  total_points integer NOT NULL DEFAULT 0, used_points integer NOT NULL DEFAULT 0
);
CREATE TABLE point_transactions (user_id integer, amount integer, op text, kind text, idempotency_key text UNIQUE);
CREATE TABLE monthly_resets (balances_reset_at integer);
CREATE TABLE game_rounds (
  id bigint PRIMARY KEY, user_id integer, bet integer, request_id text, created_at integer,
  game text, status text, state jsonb, result jsonb, finished_at integer, updated_at integer
);
CREATE TABLE fair_seeds (user_id integer PRIMARY KEY, server_seed text, client_seed text, nonce integer);
CREATE FUNCTION fair_hash(t text) RETURNS text LANGUAGE sql AS $$ SELECT md5(t) $$;
CREATE FUNCTION points_move(p_user_id integer, p_amount integer, p_op text, p_kind text,
  p_ref_type text DEFAULT NULL, p_ref_id text DEFAULT NULL, p_idempotency_key text DEFAULT NULL, p_meta jsonb DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql AS $$
BEGIN
  -- Como la de verdad: la misma clave no mueve el saldo dos veces.
  IF p_idempotency_key IS NOT NULL AND EXISTS (SELECT 1 FROM point_transactions WHERE idempotency_key = p_idempotency_key) THEN
    RETURN (SELECT total_points - used_points FROM users WHERE id = p_user_id);
  END IF;
  INSERT INTO point_transactions VALUES (p_user_id, p_amount, p_op, p_kind, p_idempotency_key);
  IF p_op = 'debit' THEN UPDATE users SET used_points = used_points + p_amount WHERE id = p_user_id;
  ELSE UPDATE users SET total_points = total_points + p_amount WHERE id = p_user_id; END IF;
  RETURN (SELECT total_points - used_points FROM users WHERE id = p_user_id);
END $$;
`;

type Db = ReturnType<typeof memoryDb>;

const NOW = "floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint";

/** Ronda con el despegue y la explosión relativos a ahora (en ms). */
async function round(db: Db, id: number, point: number, startsInMs: number, crashesInMs: number) {
  await db.exec(`
    INSERT INTO crash_rounds (id, server_seed, server_seed_hash, point, rtp, max_mult, growth,
                              created_at_ms, starts_at_ms, crash_at_ms, pause_ms)
    VALUES (${id}, 's', 'h', ${point}, 0.97, 1000, 0.06, ${NOW} - 10000, ${NOW} + ${startsInMs}, ${NOW} + ${crashesInMs}, 3000);
  `);
}

async function bet(db: Db, roundId: number, userId: number, amount: number, auto: number | null = null) {
  await db.exec(`
    INSERT INTO crash_bets (round_id, user_id, request_id, bet, auto_cashout, created_at)
    VALUES (${roundId}, ${userId}, 'r${roundId}-${userId}', ${amount}, ${auto ?? "NULL"}, extract(epoch FROM now())::integer);
    UPDATE users SET used_points = used_points + ${amount} WHERE id = ${userId};
  `);
}

const balance = async (db: Db, userId: number) =>
  Number((await db.query<{ b: number }>(`SELECT total_points - used_points AS b FROM users WHERE id = ${userId}`)).rows[0].b);

const cashout = async (db: Db, userId: number, roundId: number) =>
  (await db.query<{ r: { bet: Record<string, unknown>; balance: number } }>(`SELECT crash_cashout(${userId}, ${roundId}) AS r`)).rows[0].r;

describe("0029 crash: retiradas tarde, repetidas y a la vez que la liquidación", () => {
  let db: Db;

  beforeEach(async () => {
    db = memoryDb();
    await db.exec(BASE);
    await db.exec(migration("0029_crash_live.sql"));
    await db.exec(`INSERT INTO users (id, total_points) VALUES (4, 1000), (54, 1000);`);
  });

  it("retirar cuando la ronda ya explotó (lo de hoy): pierde, no cobra ni paga nada más", async () => {
    await round(db, 36, 1.07, -2000, -1400);
    await bet(db, 36, 4, 230);
    expect(await balance(db, 4)).toBe(770);

    const first = await cashout(db, 4, 36);
    expect(first.bet).toMatchObject({ status: "lost", mode: "bust", payout: 0 });
    expect(first.balance).toBe(770);

    // Reintento (doble clic o la extensión reintentando): igual, sin moverse nada.
    const again = await cashout(db, 4, 36);
    expect(again.bet).toMatchObject({ status: "lost", payout: 0 });
    expect(await balance(db, 4)).toBe(770);

    // Y la liquidación posterior tampoco la toca.
    await db.exec(`SELECT crash_settle_round(36)`);
    expect(await balance(db, 4)).toBe(770);
  });

  it("retirar en vuelo paga una sola vez aunque se repita y aunque luego se liquide", async () => {
    await round(db, 40, 50, -3000, 60000);
    await bet(db, 40, 54, 100);

    const won = await cashout(db, 54, 40);
    expect(won.bet).toMatchObject({ status: "won", mode: "manual" });
    const paid = Number(won.bet.payout);
    expect(paid).toBeGreaterThan(100);
    expect(await balance(db, 54)).toBe(900 + paid);

    await cashout(db, 54, 40);
    await cashout(db, 54, 40);
    await db.exec(`UPDATE crash_rounds SET crash_at_ms = ${NOW} - 1 WHERE id = 40; SELECT crash_settle_round(40);`);
    expect(await balance(db, 54)).toBe(900 + paid);
    expect((await db.query(`SELECT * FROM point_transactions WHERE user_id = 54 AND kind = 'crash_payout'`)).rows).toHaveLength(1);
  });

  it("si la liquidación llega antes que la retirada, la retirada no paga otra vez", async () => {
    await round(db, 41, 1.5, -2000, -100);
    await bet(db, 41, 4, 100, 1.2);
    await db.exec(`SELECT crash_settle_round(41)`);
    expect(await balance(db, 4)).toBe(900 + 120);

    const late = await cashout(db, 4, 41);
    expect(late.bet).toMatchObject({ status: "won", mode: "auto", payout: 120 });
    expect(await balance(db, 4)).toBe(1020);
  });

  it("antes del despegue no se puede retirar; sin apuesta, BET_NOT_FOUND", async () => {
    await round(db, 42, 3, 5000, 20000);
    await bet(db, 42, 4, 50);
    await expect(cashout(db, 4, 42)).rejects.toThrow(/ROUND_NOT_STARTED/);
    await expect(cashout(db, 54, 42)).rejects.toThrow(/BET_NOT_FOUND/);
    expect(await balance(db, 4)).toBe(950);
  });
});
