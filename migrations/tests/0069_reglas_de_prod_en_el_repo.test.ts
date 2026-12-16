import { describe, expect, it } from "vitest";

import { memoryDb, migration } from "./helpers";

const SCHEMA = `
CREATE TABLE products (id integer PRIMARY KEY, counts_for_cap boolean DEFAULT true);
CREATE TABLE users (id integer PRIMARY KEY);
CREATE TABLE orders (id integer PRIMARY KEY, user_id integer, product_id integer, bid_round integer,
  status integer, currency text, created_at integer);
CREATE TABLE stream_sessions (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, started_at integer NOT NULL, ended_at integer, day date NOT NULL);
CREATE TABLE app_settings (key text PRIMARY KEY, value jsonb);
CREATE FUNCTION ad_month(ts integer) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT to_char(to_timestamp(ts) AT TIME ZONE 'Europe/Andorra', 'YYYY-MM')
$$;
CREATE FUNCTION shop_cfg(p_key text, p_default numeric) RETURNS numeric LANGUAGE sql STABLE AS $$
  SELECT COALESCE((SELECT (value ->> p_key)::numeric FROM app_settings WHERE key = 'shop'), p_default)
$$;
`;

describe("0069 · reglas de producción copiadas al repo", () => {
  it("se aplica dos veces; las pujas piden directo y el tope normal es de 7 días", async () => {
    const db = memoryDb();
    await db.exec(SCHEMA);
    await db.exec(migration("0069_reglas_de_prod_en_el_repo.sql"));
    await db.exec(migration("0069_reglas_de_prod_en_el_repo.sql"));

    const now = Date.UTC(2026, 11, 16, 12) / 1000;
    const day = 86400;
    await db.exec(`INSERT INTO products VALUES (1, true);
      INSERT INTO orders VALUES (1, 5, 1, 1, 1, 'points', ${now - 8 * day}), (2, 6, 1, 1, 1, 'points', ${now - 2 * day});`);
    const wins = async (user: number) =>
      (await db.query<{ n: number }>("SELECT auction_wins_in_month($1, $2, 'points') n", [user, now])).rows[0].n;
    expect(await wins(5)).toBe(0); // ganó hace 8 días: ya puede
    expect(await wins(6)).toBe(1); // hace 2 días: todavía no

    // Sin directo abierto, place_bid rechaza antes de mirar nada más.
    await expect(db.query("SELECT place_bid(1, 1, 100)")).rejects.toThrow("AUCTION_NOT_ACTIVE");
  });
});
