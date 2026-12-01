import { beforeEach, describe, expect, it } from "vitest";

import { memoryDb, migration } from "./helpers";

// Lo mínimo de las migraciones anteriores (como en el test de la 0051).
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

describe("0061 · desempate por sorteo en «¿cuánto paga?»", () => {
  let db: ReturnType<typeof memoryDb>;
  const one = async <T>(sql: string, params: unknown[] = []) => (await db.query<{ r: T }>(sql, params)).rows[0].r;

  beforeEach(async () => {
    db = memoryDb();
    await db.exec(BASE);
    await db.exec("ALTER TABLE users ADD COLUMN image text");
    await db.exec(migration("0038_stream_predictions.sql"));
    await db.exec(migration("0042_classic_predictions.sql"));
    await db.exec(migration("0049_predictions_chat.sql"));
    await db.exec(`
      INSERT INTO users (id, username, total_points, image) VALUES
        (1, 'ana', 0, 'https://cdn.example/ana.png'), (2, 'pepe', 0, NULL), (3, 'luis', 0, ''), (4, 'eva', 0, NULL);
      INSERT INTO stream_sessions (started_at, day) VALUES (${NOW} - 600, (now() AT TIME ZONE 'Europe/Andorra')::date);
    `);
    await db.exec(migration("0051_origin_vote_timer_discord.sql"));
    await db.exec(migration("0061_desempate_sorteo.sql"));
    await db.exec(migration("0061_desempate_sorteo.sql")); // se puede aplicar dos veces
  });

  const play = async (votes: Array<[number, number]>, result: number) => {
    const id = (await one<{ id: number }>("SELECT stream_prediction_create('¿Cuánto paga?', 'number', NULL, 100, 1000, 'admin') r")).id;
    for (const [user, n] of votes) await one("SELECT stream_prediction_vote($1, $2, NULL, $3, 'twitch') r", [id, user, n]);
    await one("SELECT stream_prediction_close($1) r", [id]);
    const preview = await one<{ name: string; tied: string[] | null }>("SELECT stream_prediction_preview($1, $2) r", [id, result]);
    await one("SELECT stream_prediction_resolve($1, NULL, $2) r", [id, result]);
    const overlay = await one<{ winner: { name: string }; tied: Array<{ name: string; avatar: string | null; winner: boolean }> | null }>(
      "SELECT stream_prediction_overlay(60, $1) r",
      [id]
    );
    const paid = await one<number>("SELECT COALESCE(sum(amount), 0)::int r FROM point_transactions WHERE kind = 'prediction'");
    return { preview, overlay, paid };
  };

  it("sin empate gana el más cercano y no hay lista de empatados", async () => {
    const { preview, overlay, paid } = await play([[1, 280], [2, 350], [3, 500]], 300);
    expect(preview.tied).toBeNull();
    expect(overlay.winner.name).toBe("ana");
    expect(overlay.tied).toBeNull();
    expect(paid).toBe(100);
  });

  it("con empate (misma distancia o mismo número) se sortea entre todos y se guardan los empatados", async () => {
    const winners = new Set<string>();
    for (let i = 0; i < 12; i++) {
      await db.exec("DELETE FROM point_transactions; UPDATE stream_predictions SET status = 'resolved' WHERE status <> 'resolved'");
      const { preview, overlay, paid } = await play([[1, 280], [2, 320], [3, 320], [4, 500]], 300);
      expect(preview.tied).toEqual(["ana", "pepe", "luis"]);
      const tied = overlay.tied ?? [];
      expect(tied.map((t) => t.name)).toEqual(["ana", "pepe", "luis"]);
      expect(tied.filter((t) => t.winner)).toHaveLength(1);
      expect(tied.find((t) => t.winner)?.name).toBe(overlay.winner.name);
      expect(tied[0].avatar).toBe("https://cdn.example/ana.png");
      expect(tied[2].avatar).toBeNull();
      expect(paid).toBe(100); // un solo ganador cobra
      winners.add(overlay.winner.name);
    }
    // Sorteo de verdad: en 12 rondas no gana siempre el mismo.
    expect(winners.size).toBeGreaterThan(1);
  });
});
