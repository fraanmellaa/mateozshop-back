import { describe, expect, it } from "vitest";

import { memoryDb, migration } from "./helpers";

const BASE = `
CREATE TABLE users (
  id integer PRIMARY KEY, username text, kick_username text, twitch_username text,
  is_banned boolean DEFAULT false, deleted_at integer,
  total_points integer NOT NULL DEFAULT 0, used_points integer NOT NULL DEFAULT 0
);
CREATE TABLE stream_sessions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, platform text NOT NULL DEFAULT 'kick',
  started_at integer NOT NULL, ended_at integer, day date NOT NULL
);
CREATE TABLE app_settings (key text PRIMARY KEY, value jsonb NOT NULL, updated_at integer NOT NULL);
CREATE TABLE point_transactions (user_id integer, amount integer, op text, kind text, idempotency_key text UNIQUE);
CREATE FUNCTION ad_month(ts integer) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT to_char(to_timestamp(ts) AT TIME ZONE 'Europe/Andorra', 'YYYY-MM')
$$;
CREATE FUNCTION points_move(p_user_id integer, p_amount integer, p_op text, p_kind text,
  p_ref_type text DEFAULT NULL, p_ref_id text DEFAULT NULL, p_idempotency_key text DEFAULT NULL, p_meta jsonb DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_balance integer;
BEGIN
  IF (SELECT is_banned FROM users WHERE id = p_user_id) THEN RAISE EXCEPTION 'USER_BANNED'; END IF;
  IF p_op = 'debit' THEN
    IF (SELECT total_points - used_points FROM users WHERE id = p_user_id) < p_amount THEN
      RAISE EXCEPTION 'INSUFFICIENT_POINTS';
    END IF;
    UPDATE users SET used_points = used_points + p_amount WHERE id = p_user_id;
  ELSIF p_op = 'refund' THEN
    UPDATE users SET used_points = used_points - p_amount WHERE id = p_user_id;
  ELSE
    UPDATE users SET total_points = total_points + p_amount WHERE id = p_user_id;
  END IF;
  INSERT INTO point_transactions VALUES (p_user_id, p_amount, p_op, p_kind, p_idempotency_key);
  SELECT total_points - used_points INTO v_balance FROM users WHERE id = p_user_id;
  RETURN v_balance;
END $$;
`;

// Lo que llama HOY el back publicado (rama main) en predicciones: nombre de la
// función y parámetros que manda. Tras aplicar de la 0048 a la 0053 cada llamada
// tiene que seguir encontrando UNA función que la acepte (los parámetros que no
// manda, con valor por defecto), que es como las resuelve la API de Supabase.
const PUBLISHED: Array<[string, string[]]> = [
  ["classic_prediction_sync", []],
  ["classic_prediction_user_list", ["p_user_id"]],
  ["classic_prediction_admin_list", ["p_limit"]],
  ["classic_prediction_template_save", ["p_id", "p_title", "p_option_a", "p_option_b", "p_min_bet", "p_max_bet", "p_is_active", "p_sort_order"]],
  ["classic_prediction_create", ["p_title", "p_option_a", "p_option_b", "p_lock_mode", "p_seconds", "p_min_bet", "p_max_bet", "p_admin"]],
  ["classic_prediction_lock", ["p_prediction_id", "p_admin"]],
  ["classic_prediction_cancel", ["p_prediction_id", "p_admin", "p_reason"]],
  ["classic_prediction_resolve", ["p_prediction_id", "p_winner", "p_admin"]],
  ["classic_prediction_cancel_all", ["p_reason"]],
  ["classic_prediction_bet", ["p_user_id", "p_prediction_id", "p_side", "p_amount", "p_request_id"]],
  ["stream_prediction_admin_list", ["p_limit"]],
  ["stream_prediction_current", ["p_user_id"]],
  ["stream_prediction_create", ["p_question", "p_kind", "p_options", "p_winner_points", "p_max_per_stream", "p_admin"]],
  ["stream_prediction_close", ["p_prediction_id"]],
  ["stream_prediction_cancel", ["p_prediction_id"]],
  ["stream_prediction_resolve", ["p_prediction_id", "p_option", "p_number"]],
  ["stream_prediction_vote", ["p_prediction_id", "p_user_id", "p_option", "p_number"]],
];

describe("0048–0053 · el back publicado sigue funcionando", () => {
  it("cada llamada del código publicado sigue teniendo una (y solo una) función que la acepta", async () => {
    const db = memoryDb();
    await db.exec(BASE);
    await db.exec(`
      CREATE TABLE chat_activity (user_id integer PRIMARY KEY, last_chat_at integer NOT NULL);
      CREATE TABLE rain_events (
        id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, kind text NOT NULL, points integer NOT NULL, window_seconds integer NOT NULL,
        issuer_platform text, issuer_id text, event_id text UNIQUE, stream_session_id bigint, stream_started_at integer NOT NULL,
        recipients integer NOT NULL DEFAULT 0, total_points bigint NOT NULL DEFAULT 0, created_at integer NOT NULL
      );
    `);
    await db.exec(migration("0038_stream_predictions.sql"));
    await db.exec(migration("0042_classic_predictions.sql"));
    for (const file of [
      "0048_stream_points.sql", "0049_predictions_chat.sql", "0050_chat_bot.sql",
      "0051_origin_vote_timer_discord.sql", "0052_panel_directo.sql", "0053_chat_bot_cuenta.sql",
    ]) {
      await db.exec(migration(file));
    }

    const functions = (
      await db.query<{ name: string; args: string[] | null; defaults: number }>(
        "SELECT proname AS name, proargnames AS args, pronargdefaults AS defaults FROM pg_proc WHERE pronamespace = 'public'::regnamespace"
      )
    ).rows;

    for (const [name, sent] of PUBLISHED) {
      const accepting = functions.filter((fn) => {
        if (fn.name !== name) return false;
        const args = fn.args ?? [];
        if (!sent.every((arg) => args.includes(arg))) return false;
        // Los que no se mandan tienen que ser de los últimos, que son los que llevan valor por defecto.
        const optional = new Set(args.slice(args.length - fn.defaults));
        return args.every((arg) => sent.includes(arg) || optional.has(arg));
      });
      expect(accepting.length, `${name}(${sent.join(", ")})`).toBe(1);
    }
  });
});
