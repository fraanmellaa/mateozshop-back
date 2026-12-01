import { beforeEach, describe, expect, it } from "vitest";

import { memoryDb, migration } from "./helpers";

// Lo mínimo de las migraciones anteriores (igual que en el test de la 0049).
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
const NOW = "extract(epoch FROM now())::integer";
const ORIGINS = ["web", "kick", "twitch", "discord"] as const;

describe("0051 · origen, tiempo para votar y eventos de Discord", () => {
  let db: ReturnType<typeof memoryDb>;
  let request = 0;

  const one = async <T>(sql: string, params: unknown[] = []) => (await db.query<{ r: T }>(sql, params)).rows[0].r;
  const requestId = () => `request-${String(++request).padStart(6, "0")}`;

  beforeEach(async () => {
    db = memoryDb();
    await db.exec(BASE);
    await db.exec(migration("0038_stream_predictions.sql"));
    await db.exec(migration("0042_classic_predictions.sql"));
    await db.exec(migration("0049_predictions_chat.sql"));
    await db.exec(`
      INSERT INTO users (id, username, kick_username, twitch_username, total_points) VALUES
        (1, 'ana', 'ana_kick', 'ana_tw', 10000), (2, 'pepe', NULL, NULL, 10000),
        (3, 'luis', 'luis_k', NULL, 10000), (4, 'eva', NULL, 'eva_tw', 10000);
      INSERT INTO stream_sessions (started_at, day) VALUES (${NOW} - 600, (now() AT TIME ZONE 'Europe/Andorra')::date);
    `);
    // Dos veces: se puede repetir.
    await db.exec(migration("0051_origin_vote_timer_discord.sql"));
    await db.exec(migration("0051_origin_vote_timer_discord.sql"));
  });

  const openBonus = async () =>
    (await one<{ ok: boolean; id: number }>(
      "SELECT stream_prediction_create('¿Cuánto paga el bono?', 'number', NULL, 2500, 5, 'admin') r"
    )).id;
  const vote = (userId: number, id: number, number: number, origin: string) =>
    one<{ ok: boolean }>("SELECT stream_prediction_vote($1, $2, NULL, $3, $4) r", [id, userId, number, origin]);
  const overlay = () => one<Record<string, unknown> | null>("SELECT stream_prediction_overlay(60) r");

  it("no deja dos versiones de la misma función", async () => {
    for (const name of [
      "stream_prediction_vote", "stream_prediction_chat_vote", "stream_prediction_overlay",
      "classic_prediction_bet_option", "classic_prediction_chat_bet", "classic_prediction_overlay",
    ]) {
      expect(await one<number>("SELECT count(*)::integer r FROM pg_proc WHERE proname = $1", [name]), name).toBe(1);
    }
  });

  it("el segundo voto falla venga del origen que venga", async () => {
    for (const first of ORIGINS) {
      const id = await openBonus();
      expect(await vote(1, id, 350, first)).toMatchObject({ ok: true });
      for (const second of ORIGINS) {
        await expect(vote(1, id, 400, second), `${first} → ${second}`).rejects.toThrow(/ALREADY_VOTED/);
      }
      // Tampoco por el voto «a la que esté abierta» (chat y Discord).
      await expect(db.query("SELECT stream_prediction_chat_vote(1, 400, 'discord')")).rejects.toThrow(/ALREADY_VOTED/);
      await expect(db.query("SELECT stream_prediction_chat_vote(1, 400)")).rejects.toThrow(/ALREADY_VOTED/);

      const votes = (await db.query("SELECT origin, number_value::float8 n FROM stream_prediction_votes WHERE prediction_id = $1", [id])).rows;
      expect(votes).toEqual([{ origin: first, n: 350 }]);
      await db.query("SELECT stream_prediction_cancel($1)", [id]);
    }
  });

  it("la llamada de antes (sin origen) sigue votando y cuenta como web", async () => {
    const id = await openBonus();
    await db.query("SELECT stream_prediction_vote($1, 2, NULL, 120)", [id]);
    expect(await one<string>("SELECT origin r FROM stream_prediction_votes WHERE user_id = 2")).toBe("web");
  });

  it("el overlay enseña cada voto con el nombre de la plataforma desde la que se votó", async () => {
    const id = await openBonus();
    await vote(1, id, 100, "kick");
    await vote(2, id, 200, "kick"); // sin nombre de Kick: el de la tienda
    await vote(3, id, 300, "web");
    await vote(4, id, 400, "twitch");
    const data = await overlay();
    expect(data?.recent).toEqual([
      { id: expect.any(Number), name: "eva_tw", origin: "twitch", number: 400 },
      { id: expect.any(Number), name: "luis", origin: "web", number: 300 },
      { id: expect.any(Number), name: "pepe", origin: "kick", number: 200 },
      { id: expect.any(Number), name: "ana_kick", origin: "kick", number: 100 },
    ]);

    await db.query("SELECT stream_prediction_close($1)", [id]);
    await db.query("SELECT stream_prediction_resolve($1, NULL, 390)", [id]);
    const resolved = await overlay();
    expect(resolved?.winner).toEqual({ name: "eva_tw", origin: "twitch", number: 400 });
    expect((resolved?.closest as Array<{ name: string }>).map((c) => c.name)).toEqual(["eva_tw", "luis", "pepe", "ana_kick"]);
  });

  it("con el tiempo agotado no entra ningún voto y se cierra sola una sola vez", async () => {
    const id = await openBonus();
    const closes = await one<number>("SELECT stream_prediction_set_timer($1, 60) r", [id]);
    const created = await one<number>("SELECT created_at r FROM stream_predictions WHERE id = $1", [id]);
    expect(closes).toBe(created + 60);

    await vote(1, id, 350, "web");
    expect(await overlay()).toMatchObject({ status: "open", expired: false, closesAt: closes });
    expect(await one<number | null>("SELECT stream_prediction_autoclose() r")).toBeNull();

    // Pasa el tiempo: la fila sigue `open`, pero ya nadie puede votar.
    await db.exec(`UPDATE stream_predictions SET closes_at = ${NOW} - 5 WHERE id = ${id}`);
    for (const origin of ORIGINS) {
      await expect(vote(2, id, 100, origin), origin).rejects.toThrow(/PREDICTION_CLOSED/);
    }
    await expect(db.query("SELECT stream_prediction_chat_vote(2, 100, 'kick')")).rejects.toThrow(/PREDICTION_CLOSED/);
    expect(await overlay()).toMatchObject({ status: "closed", expired: true, votes: 1 });
    expect(await one<Record<string, unknown>>("SELECT stream_prediction_current(1) r")).toMatchObject({
      status: "closed", expired: true, myVote: { number: 350 },
    });

    // Solo la primera llamada se lleva el id (y es la que avisa).
    expect(await one<number | null>("SELECT stream_prediction_autoclose() r")).toBe(id);
    expect(await one<number | null>("SELECT stream_prediction_autoclose() r")).toBeNull();
    const row = (await db.query<{ status: string; ok: boolean }>(
      "SELECT status, closed_at = closes_at AS ok FROM stream_predictions WHERE id = $1", [id]
    )).rows[0];
    expect(row).toEqual({ status: "closed", ok: true });
    expect(await overlay()).toMatchObject({ status: "closed", expired: false });

    // Ya cerrada, se puede poner el resultado.
    expect(await one<Record<string, unknown>>("SELECT stream_prediction_resolve($1, NULL, 300) r", [id])).toMatchObject({
      winnerUserId: 1,
    });
  });

  it("sin tiempo (vacío o 0) se cierra a mano, como antes", async () => {
    const id = await openBonus();
    expect(await one<number | null>("SELECT stream_prediction_set_timer($1, 0) r", [id])).toBeNull();
    expect(await one<number | null>("SELECT stream_prediction_set_timer($1, NULL) r", [id])).toBeNull();
    await vote(1, id, 10, "web");
    expect(await one<number | null>("SELECT stream_prediction_autoclose() r")).toBeNull();
    expect(await overlay()).toMatchObject({ status: "open", closesAt: null });
  });

  it("cada jugada de una Classic deja su fila con el origen, también al subir la apuesta", async () => {
    const { id } = await one<{ id: number }>(
      `SELECT classic_prediction_create_options('¿Cuánto sacamos?', '["0 - 10", "10 - 20", "Más de 20"]'::jsonb,
                                                'manual', NULL, 10, 100000, 'admin') r`
    );
    const bet = (userId: number, option: number, amount: number, origin: string, key = requestId()) =>
      one<Record<string, unknown>>("SELECT classic_prediction_bet_option($1, $2, $3, $4, $5, false, $6) r", [
        userId, id, option, amount, key, origin,
      ]);

    await bet(1, 0, 500, "kick");
    await bet(2, 2, 1000, "discord");
    await bet(1, 0, 250, "twitch"); // sube su apuesta desde otro sitio
    const repeated = requestId();
    await bet(3, 1, 300, "web", repeated);
    expect(await bet(3, 1, 300, "web", repeated)).toMatchObject({ duplicate: true }); // reintento: no cobra ni apunta
    // Las llamadas sin origen: la de la extensión de antes ('web') y la del chat ('kick').
    await db.query("SELECT classic_prediction_bet_option(4, $1, 1, 40, 'old-request-0001')", [id]);
    await db.query("SELECT classic_prediction_chat_bet(4, 1, 60, 'chat-request-0001')");
    await expect(bet(1, 1, 100, "web")).rejects.toThrow(/SIDE_LOCKED/); // la que falla no apunta nada

    const data = await one<{ recentBets: unknown[]; options: Array<{ pool: number }> }>("SELECT classic_prediction_overlay(60) r");
    expect(data.recentBets).toEqual([
      { id: expect.any(Number), name: "eva", origin: "kick", option: 1, amount: 60 },
      { id: expect.any(Number), name: "eva", origin: "web", option: 1, amount: 40 },
      { id: expect.any(Number), name: "luis", origin: "web", option: 1, amount: 300 },
      { id: expect.any(Number), name: "ana_tw", origin: "twitch", option: 0, amount: 250 },
      { id: expect.any(Number), name: "pepe", origin: "discord", option: 2, amount: 1000 },
      { id: expect.any(Number), name: "ana_kick", origin: "kick", option: 0, amount: 500 },
    ]);
    expect(data.options.map((option) => Number(option.pool))).toEqual([750, 400, 1000]);

    // Como mucho las 10 últimas.
    for (let i = 0; i < 8; i++) await bet(2, 2, 10, "discord");
    const many = await one<{ recentBets: unknown[] }>("SELECT classic_prediction_overlay(60) r");
    expect(many.recentBets).toHaveLength(10);

    // Por id se lee esté como esté (anulada incluida).
    await db.query("SELECT classic_prediction_cancel($1, 'admin', 'admin')", [id]);
    expect(await one<unknown>("SELECT classic_prediction_overlay(60) r")).toBeNull();
    expect(await one<Record<string, unknown>>("SELECT classic_prediction_overlay(60, $1) r", [id])).toMatchObject({
      id, status: "cancelled",
    });
  });

  it("apunta los eventos en orden y tira los viejos", async () => {
    const add = (type: string, data: unknown) =>
      one<number>("SELECT stream_event_add($1, $2::jsonb) r", [type, JSON.stringify(data)]);
    const first = await add("directo_on", { titulo: "Bonus hunt" });
    const second = await add("lluvia", { puntos: 50 });
    expect(second).toBeGreaterThan(first);
    await expect(add("otro", {})).rejects.toThrow(/INVALID_EVENT/);

    await db.exec(`UPDATE stream_events SET created_at = ${NOW} - 8 * 86400 WHERE id = ${first}`);
    await add("bono", { id: 1, estado: "abierta" });
    const rows = (await db.query("SELECT type, data FROM stream_events ORDER BY id")).rows;
    expect(rows).toEqual([
      { type: "lluvia", data: { puntos: 50 } },
      { type: "bono", data: { id: 1, estado: "abierta" } },
    ]);
  });
});
