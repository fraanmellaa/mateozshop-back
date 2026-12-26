import { beforeEach, describe, expect, it } from "vitest";

import { memoryDb, migration, PRODUCTS_TABLE } from "./helpers";

// Lo mínimo para place_bid (0069) y shop_open_state (0039). `now()` se
// sustituye por un reloj de prueba (test_clock): las funciones se crean con
// search_path «public, pg_catalog», así que su now() es public.now().
const SCHEMA = `
${PRODUCTS_TABLE}
CREATE TABLE users (
  id integer PRIMARY KEY, is_banned boolean DEFAULT false, is_verified boolean DEFAULT false,
  adult_confirmed_at integer, kick_id text, twitch_id text, twitch_created_at integer,
  kick_linked_at integer, steam_trade_url text
);
CREATE TABLE stream_sessions (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, started_at integer NOT NULL, ended_at integer, day date NOT NULL);
CREATE TABLE app_settings (key text PRIMARY KEY, value jsonb, updated_at integer);
CREATE TABLE monthly_resets (month text PRIMARY KEY, started_at integer, completed_at integer);
CREATE TABLE orders (id integer PRIMARY KEY, user_id integer, product_id integer, bid_round integer,
  status integer, currency text, created_at integer);
CREATE TABLE product_bids (id integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY, product_id integer, user_id integer,
  amount integer, created_at integer, auction_round integer);
CREATE TABLE wallet_moves (currency text, user_id integer, amount integer, op text);
CREATE TABLE test_clock (t integer NOT NULL);
INSERT INTO test_clock VALUES (0);
CREATE FUNCTION public.now() RETURNS timestamptz LANGUAGE sql STABLE AS $$
  SELECT to_timestamp((SELECT t FROM test_clock))
$$;
CREATE FUNCTION ad_month(ts integer) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT to_char(to_timestamp(ts) AT TIME ZONE 'Europe/Andorra', 'YYYY-MM')
$$;
CREATE FUNCTION shop_cfg(p_key text, p_default numeric) RETURNS numeric LANGUAGE sql STABLE AS $$
  SELECT COALESCE((SELECT (value ->> p_key)::numeric FROM app_settings WHERE key = 'shop'), p_default)
$$;
CREATE FUNCTION auction_hold_voided(p_held_at integer, p_currency text) RETURNS boolean LANGUAGE sql AS $$
  SELECT false
$$;
CREATE FUNCTION wallet_move(p_currency text, p_user_id integer, p_amount integer, p_op text, p_kind text,
  p_ref_type text, p_ref_id text, p_key text, p_meta jsonb) RETURNS integer LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO wallet_moves VALUES (p_currency, p_user_id, p_amount, p_op);
  RETURN 100000;
END $$;
`;

/** Una función tal cual está en una migración anterior (para no copiarla a mano). */
function fnFrom(file: string, name: string): string {
  const match = migration(file).match(new RegExp(`CREATE OR REPLACE FUNCTION ${name}\\([\\s\\S]*?END \\$\\$;`));
  if (!match) throw new Error(`${name} no está en ${file}`);
  return match[0];
}

const utc = (y: number, m: number, d: number, h = 0, min = 0) => Date.UTC(y, m - 1, d, h, min) / 1000;
const HOUR = 3600;

describe("0073 · premios VIP solo en las últimas 48 h de la temporada", () => {
  let db: ReturnType<typeof memoryDb>;

  beforeEach(async () => {
    db = memoryDb();
    await db.exec(SCHEMA);
    await db.exec("SET search_path TO public, pg_catalog;");
    await db.exec(fnFrom("0039_auctions_vip.sql", "auction_opening_blocked"));
    await db.exec(fnFrom("0039_auctions_vip.sql", "shop_open_state"));
    await db.exec(migration("0069_reglas_de_prod_en_el_repo.sql"));
    await db.exec(migration("0058_pujas_sin_directo.sql").match(/CREATE OR REPLACE FUNCTION vip_product_state[\s\S]*?END \$\$;/)![0]);
    await db.exec(migration("0073_vip_ultimas_48h.sql"));
    await db.exec(migration("0073_vip_ultimas_48h.sql")); // se puede aplicar dos veces
  });

  const opensAt = async (now: number) =>
    (await db.query<{ t: number }>("SELECT vip_window_opens_at($1) t", [now])).rows[0].t;
  const state = async (now: number, from: number | null = null) =>
    (await db.query<{ s: string }>("SELECT vip_product_state($1, $2) s", [from, now])).rows[0].s;

  it("diciembre de 2026: abre el 30/12 a las 00:00 de Andorra (29/12 23:00 UTC) hasta el cambio de año", async () => {
    const opens = utc(2026, 12, 29, 23);
    expect(await opensAt(utc(2026, 12, 1, 12))).toBe(opens);
    expect(await opensAt(utc(2026, 12, 31, 22, 59))).toBe(opens);
    expect(await state(opens - 1)).toBe("upcoming");
    expect(await state(opens)).toBe("open");
    expect(await state(utc(2026, 12, 31, 22, 59))).toBe("open");
    // 1/1/2027 00:00 de Andorra: ya es enero y la ventana de enero queda lejos.
    expect(await state(utc(2026, 12, 31, 23))).toBe("upcoming");
    expect(await opensAt(utc(2026, 12, 31, 23))).toBe(utc(2027, 1, 29, 23));
  });

  it("la fecha del premio ya no cuenta", async () => {
    const inside = utc(2026, 12, 30, 12);
    const outside = utc(2026, 12, 10, 12);
    expect(await state(inside, null)).toBe("open");
    expect(await state(inside, utc(2027, 3, 1))).toBe("open");
    expect(await state(outside, utc(2026, 12, 1))).toBe("upcoming");
    expect(await state(outside, utc(2026, 11, 1))).toBe("upcoming");
  });

  it("meses de 30 y 31 días, febrero y bisiesto", async () => {
    expect(await opensAt(utc(2026, 11, 5))).toBe(utc(2026, 11, 28, 23)); // 29/11 00:00 (CET)
    expect(await opensAt(utc(2026, 7, 5))).toBe(utc(2026, 7, 29, 22)); // 30/07 00:00 (CEST)
    expect(await opensAt(utc(2026, 6, 5))).toBe(utc(2026, 6, 28, 22)); // 29/06 00:00 (CEST)
    expect(await opensAt(utc(2027, 2, 5))).toBe(utc(2027, 2, 26, 23)); // 27/02 00:00
    expect(await opensAt(utc(2028, 2, 5))).toBe(utc(2028, 2, 27, 23)); // 28/02/2028 00:00 (bisiesto)
  });

  it("cambio de hora: la ventana sigue el reloj de Andorra", async () => {
    // Octubre 2026 (cambio el 25, antes de la ventana): mes empezado en verano, abre en invierno.
    expect(await opensAt(utc(2026, 10, 10))).toBe(utc(2026, 10, 29, 23));
    // Marzo 2027 (cambio el 28): mes empezado en invierno, abre en verano.
    expect(await opensAt(utc(2027, 3, 5))).toBe(utc(2027, 3, 29, 22));
    // Octubre 2027: el cambio cae el 31, dentro de la ventana (49 h).
    expect(await opensAt(utc(2027, 10, 5))).toBe(utc(2027, 10, 29, 22));
    expect(await state(utc(2027, 10, 31, 22, 59))).toBe("open");
    expect(await state(utc(2027, 10, 31, 23))).toBe("upcoming"); // 1/11 00:00 (CET)
    // Marzo 2025: el cambio cae el 30, dentro de la ventana (47 h).
    expect(await opensAt(utc(2025, 3, 5))).toBe(utc(2025, 3, 29, 23));
    expect(await state(utc(2025, 3, 31, 21, 59))).toBe("open");
    expect(await state(utc(2025, 3, 31, 22))).toBe("upcoming"); // 1/4 00:00 (CEST)
  });

  describe("place_bid y shop_open_state sin cambios", () => {
    const setNow = (t: number) => db.query("UPDATE test_clock SET t = $1", [t]);

    beforeEach(async () => {
      await db.exec(`
        INSERT INTO stream_sessions (started_at, day) VALUES (0, '2026-12-01');
        INSERT INTO monthly_resets (month, started_at, completed_at) VALUES ('2026-12', 0, 1), ('2027-01', 0, 1);
        INSERT INTO users (id, is_verified, adult_confirmed_at, kick_id, kick_linked_at)
          VALUES (1, true, 1, 'k1', 1), (2, true, 1, 'k2', 1);
        INSERT INTO products (name, image, price, created_at, description, stock, is_auction,
                              auction_status, currency, available_from)
          VALUES ('VIP', 'i', 100, 0, 'd', 1, true, 'waiting', 'vip', NULL),
                 ('Normal', 'i', 100, 0, 'd', 1, true, 'waiting', 'points', NULL);
      `);
    });

    it("fuera de la ventana una puja VIP da VIP_NOT_OPEN; dentro se abre", async () => {
      await setNow(utc(2026, 12, 29, 22, 59)); // 29/12 23:59 de Andorra
      await expect(db.query("SELECT place_bid(1, 1, 100)")).rejects.toThrow("VIP_NOT_OPEN");

      await setNow(utc(2026, 12, 29, 23)); // 30/12 00:00 de Andorra
      const { rows } = await db.query<{ r: { opened: boolean; currency: string } }>("SELECT place_bid(1, 1, 100) r");
      expect(rows[0].r).toMatchObject({ opened: true, currency: "vip" });
    });

    it("una puja VIP ya abierta sigue aceptando pujas aunque acabe la ventana", async () => {
      await setNow(utc(2026, 12, 31, 22, 0)); // 31/12 23:00 de Andorra: ya no se abren pujas
      await expect(db.query("SELECT place_bid(1, 1, 100)")).rejects.toThrow("MONTH_CLOSING");

      // Batalla de 2 h para que siga en marcha pasado el cambio de mes.
      await db.exec(`INSERT INTO app_settings (key, value) VALUES ('shop', '{"battleMinutes": 120}')`);
      await setNow(utc(2026, 12, 31, 21, 50)); // 31/12 22:50 de Andorra: se abre, acaba a la 00:50
      await db.query("SELECT place_bid(1, 1, 100)");
      await setNow(utc(2026, 12, 31, 23, 5)); // 1/1/2027 00:05: fuera de ventana, puja en marcha
      const { rows } = await db.query<{ r: { opened: boolean; amount: number } }>("SELECT place_bid(2, 1, 200) r");
      expect(rows[0].r).toMatchObject({ opened: false, amount: 200 });
    });

    it("los premios normales no cambian", async () => {
      await setNow(utc(2026, 12, 10, 12));
      const { rows } = await db.query<{ r: { opened: boolean } }>("SELECT place_bid(1, 2, 100) r");
      expect(rows[0].r.opened).toBe(true);
    });

    it("shop_open_state da el estado de la ventana a cada premio VIP", async () => {
      const vip = async () => (await db.query<{ s: { vip: Record<string, string> } }>("SELECT shop_open_state() s")).rows[0].s.vip;
      await setNow(utc(2026, 12, 10, 12));
      expect(await vip()).toEqual({ "1": "upcoming" });
      await setNow(utc(2026, 12, 30, 12));
      expect(await vip()).toEqual({ "1": "open" });
    });
  });
});
