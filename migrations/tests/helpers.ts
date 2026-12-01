import fs from "node:fs";
import path from "node:path";

import { PGlite } from "@electric-sql/pglite";

/** Postgres en memoria para probar migraciones. Nunca es la base de datos real. */
export function memoryDb() {
  return new PGlite();
}

export function migration(name: string): string {
  return fs.readFileSync(path.resolve(__dirname, "..", name), "utf8");
}

/** Las columnas de `products` que usan las migraciones de stock (0043 y 0044). */
export const PRODUCTS_TABLE = `
CREATE TABLE products (
  id integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  name text NOT NULL, image text NOT NULL, price integer NOT NULL, created_at integer NOT NULL,
  description text NOT NULL, stock integer DEFAULT 0 NOT NULL,
  codes jsonb DEFAULT '[]' NOT NULL, used_codes jsonb DEFAULT '[]' NOT NULL,
  sendable boolean DEFAULT false NOT NULL, is_auction boolean DEFAULT false NOT NULL,
  min_bid_increment integer DEFAULT 1 NOT NULL, auction_ends_at integer,
  current_bid integer DEFAULT 0 NOT NULL, current_bidder_user_id integer,
  auction_reopens_at integer, auction_round integer DEFAULT 1 NOT NULL,
  auction_status text DEFAULT 'in_progress' NOT NULL, auction_prize_assigned boolean DEFAULT false NOT NULL,
  auction_starting_notified boolean DEFAULT false NOT NULL,
  value_eur numeric(10,2), requires_trade_link boolean NOT NULL DEFAULT false,
  delivery_type text NOT NULL DEFAULT 'code', category text, currency text NOT NULL DEFAULT 'points',
  available_from integer, counts_for_cap boolean NOT NULL DEFAULT true
);`;

// Lo mínimo de las migraciones anteriores que usan los tres repartos: usuarios,
// directo, minutos, racha, libro de puntos (normal y VIP) y lluvias.
export const WATCH_SCHEMA = `
CREATE TABLE users (
  id integer PRIMARY KEY, twitch_id text, is_banned boolean DEFAULT false,
  is_verified boolean DEFAULT false, verified_casinos integer DEFAULT 0
);
CREATE TABLE chat_activity (user_id integer PRIMARY KEY, last_chat_at integer NOT NULL);
CREATE TABLE stream_sessions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, platform text NOT NULL DEFAULT 'kick',
  started_at integer NOT NULL, ended_at integer, day date NOT NULL DEFAULT (now() AT TIME ZONE 'Europe/Andorra')::date
);
CREATE TABLE live_days (day date PRIMARY KEY, first_started_at integer NOT NULL);
CREATE TABLE watch_ticks (minute bigint PRIMARY KEY, day date NOT NULL, users_paid integer NOT NULL DEFAULT 0,
  points_total bigint NOT NULL DEFAULT 0, created_at integer NOT NULL);
CREATE TABLE user_streaks (user_id integer PRIMARY KEY, current_streak integer NOT NULL DEFAULT 0,
  best_streak integer NOT NULL DEFAULT 0, last_day date, updated_at integer NOT NULL);
CREATE TABLE user_watch_days (user_id integer NOT NULL, day date NOT NULL, minutes integer NOT NULL DEFAULT 0, PRIMARY KEY (user_id, day));
CREATE TABLE user_month_bonus (user_id integer PRIMARY KEY, month text NOT NULL, multiplier_pct integer NOT NULL DEFAULT 0);
CREATE TABLE rain_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, kind text NOT NULL, points integer NOT NULL, window_seconds integer NOT NULL,
  issuer_platform text, issuer_id text, event_id text UNIQUE, stream_session_id bigint, stream_started_at integer NOT NULL,
  recipients integer NOT NULL DEFAULT 0, total_points bigint NOT NULL DEFAULT 0, created_at integer NOT NULL
);
CREATE TABLE legal_pages (slug text PRIMARY KEY, body text NOT NULL);
CREATE TABLE moves (user_id integer, amount integer, kind text, key text UNIQUE);
CREATE TABLE vip_transactions (user_id integer, amount integer, kind text, idempotency_key text UNIQUE);
CREATE FUNCTION ad_month(ts integer) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT to_char(to_timestamp(ts) AT TIME ZONE 'Europe/Andorra', 'YYYY-MM')
$$;
CREATE FUNCTION economy_prev_live_day(p_day date) RETURNS date LANGUAGE sql STABLE AS $$
  SELECT max(day) FROM live_days WHERE day < p_day
$$;
CREATE FUNCTION points_move(p_user_id integer, p_amount integer, p_op text, p_kind text,
  p_ref_type text DEFAULT NULL, p_ref_id text DEFAULT NULL, p_idempotency_key text DEFAULT NULL, p_meta jsonb DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO moves VALUES (p_user_id, p_amount, p_kind, p_idempotency_key);
  RETURN p_amount;
END $$;
CREATE FUNCTION vip_move(p_user_id integer, p_amount integer, p_op text, p_kind text,
  p_ref_type text DEFAULT NULL, p_ref_id text DEFAULT NULL, p_idempotency_key text DEFAULT NULL, p_meta jsonb DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO vip_transactions VALUES (p_user_id, p_amount, p_kind, p_idempotency_key);
  RETURN p_amount;
END $$;
`;
