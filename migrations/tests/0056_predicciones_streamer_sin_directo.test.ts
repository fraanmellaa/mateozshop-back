import { beforeEach, describe, expect, it } from "vitest";

import { memoryDb, migration } from "./helpers";

// Lo mínimo de las migraciones anteriores (igual que en el test de la 0051).
const SCHEMA = `
CREATE TABLE users (
  id integer PRIMARY KEY, username text, kick_username text, twitch_username text,
  is_banned boolean DEFAULT false, deleted_at integer,
  total_points integer NOT NULL DEFAULT 0, used_points integer NOT NULL DEFAULT 0
);
CREATE TABLE stream_sessions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, platform text NOT NULL DEFAULT 'kick',
  started_at integer NOT NULL, ended_at integer, day date NOT NULL DEFAULT current_date
);
CREATE TABLE app_settings (key text PRIMARY KEY, value jsonb NOT NULL, updated_at integer NOT NULL);
CREATE TABLE point_transactions (user_id integer, amount integer, op text, kind text, idempotency_key text UNIQUE);
CREATE FUNCTION points_move(p_user_id integer, p_amount integer, p_op text, p_kind text,
  p_ref_type text DEFAULT NULL, p_ref_id text DEFAULT NULL, p_idempotency_key text DEFAULT NULL, p_meta jsonb DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO point_transactions VALUES (p_user_id, p_amount, p_op, p_kind, p_idempotency_key);
  RETURN p_amount;
END $$;
`;

type Result = { ok: boolean; id?: number; reason?: string };

describe("0056 · el streamer abre predicciones sin directo", () => {
  let db: ReturnType<typeof memoryDb>;

  const create = async (allowOffline?: boolean, max = 3) =>
    (
      await db.query<{ r: Result }>(
        allowOffline === undefined
          ? "SELECT stream_prediction_create('¿Cuánto paga?', 'number', NULL, 2500, $1, 'admin') r"
          : "SELECT stream_prediction_create('¿Cuánto paga?', 'number', NULL, 2500, $1, 'admin', $2) r",
        allowOffline === undefined ? [max] : [max, allowOffline]
      )
    ).rows[0].r;

  beforeEach(async () => {
    db = memoryDb();
    await db.exec(SCHEMA);
    await db.exec(migration("0038_stream_predictions.sql"));
    await db.exec(migration("0056_predicciones_streamer_sin_directo.sql"));
    await db.exec(migration("0056_predicciones_streamer_sin_directo.sql")); // se puede aplicar dos veces
  });

  it("sin directo, como siempre, no se abre (mods y llamadas de antes)", async () => {
    expect(await create()).toEqual({ ok: false, reason: "NOT_LIVE" });
    expect(await create(false)).toEqual({ ok: false, reason: "NOT_LIVE" });
  });

  it("con p_allow_offline se abre sin sesión y no gasta el máximo del próximo directo", async () => {
    const r = await create(true, 1);
    expect(r.ok).toBe(true);
    const row = (await db.query<{ stream_session_id: number | null }>("SELECT stream_session_id FROM stream_predictions")).rows[0];
    expect(row.stream_session_id).toBeNull();
    // Sigue habiendo una sola en marcha a la vez.
    expect(await create(true, 1)).toEqual({ ok: false, reason: "ALREADY_ACTIVE" });

    await db.exec("UPDATE stream_predictions SET status = 'cancelled'");
    await db.exec("INSERT INTO stream_sessions (started_at) VALUES (extract(epoch FROM now())::integer + 5)");
    await db.exec("UPDATE stream_predictions SET status = 'resolved'");
    // En el directo nuevo, la de prueba (de antes de empezar) no cuenta para el máximo.
    expect((await create(undefined, 1)).ok).toBe(true);
  });
});
