import { beforeEach, describe, expect, it } from "vitest";

import { memoryDb, migration } from "./helpers";

const SCHEMA = `
CREATE TABLE users (id integer PRIMARY KEY, total_points integer NOT NULL DEFAULT 0, used_points integer NOT NULL DEFAULT 0);
CREATE TABLE products (id integer PRIMARY KEY, is_auction boolean, auction_status text, current_bidder_user_id integer, current_bid integer);
CREATE TABLE monthly_resets (month text PRIMARY KEY, started_at integer NOT NULL);
CREATE TABLE point_transactions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, user_id integer, amount integer, op text, kind text,
  idempotency_key text UNIQUE, created_at integer NOT NULL DEFAULT extract(epoch FROM now())::integer
);
CREATE FUNCTION points_move(p_user_id integer, p_amount integer, p_op text, p_kind text,
  p_ref_type text DEFAULT NULL, p_ref_id text DEFAULT NULL, p_idempotency_key text DEFAULT NULL, p_meta jsonb DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql AS $$
BEGIN
  UPDATE users SET used_points = used_points + p_amount WHERE id = p_user_id;
  INSERT INTO point_transactions (user_id, amount, op, kind, idempotency_key) VALUES (p_user_id, -p_amount, p_op, p_kind, p_idempotency_key);
  RETURN 0;
END $$;
`;

describe("0059 · reinicio mensual atascado", () => {
  let db: ReturnType<typeof memoryDb>;
  const now = Math.floor(Date.now() / 1000);
  const balance = async (id: number) =>
    (await db.query<{ b: number }>("SELECT total_points - used_points b FROM users WHERE id = $1", [id])).rows[0].b;

  beforeEach(async () => {
    db = memoryDb();
    await db.exec(SCHEMA);
    await db.exec(migration("0059_reinicio_mes_atascado.sql"));
    await db.exec(migration("0059_reinicio_mes_atascado.sql")); // se puede aplicar dos veces
  });

  it("a tiempo retira todo; atascado más de 3 h, respeta lo ganado después", async () => {
    // Reinicio empezado hace 5 h: lo ganado hace 1 h (ya sin bloqueo) es del mes nuevo.
    await db.exec(`
      INSERT INTO monthly_resets VALUES ('2026-12', ${now - 5 * 3600});
      INSERT INTO users VALUES (1, 1000, 0), (2, 700, 0);
      INSERT INTO point_transactions (user_id, amount, op, kind, created_at) VALUES
        (1, 900, 'credit', 'watch', ${now - 10 * 86400}),
        (1, 100, 'credit', 'watch', ${now - 3600}),
        (2, 700, 'credit', 'watch', ${now - 4 * 86400});
    `);
    const r = (await db.query<{ r: { processed: number; remaining: number } }>("SELECT economy_reset_balances('2026-12') r")).rows[0].r;
    expect(r).toEqual({ processed: 2, remaining: 0 });
    expect(await balance(1)).toBe(100);
    expect(await balance(2)).toBe(0);
    // Repetirlo no retira más.
    expect((await db.query<{ r: { processed: number } }>("SELECT economy_reset_balances('2026-12') r")).rows[0].r.processed).toBe(0);
    expect(await balance(1)).toBe(100);
  });
});
