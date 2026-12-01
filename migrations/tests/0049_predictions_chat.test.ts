import { beforeEach, describe, expect, it } from "vitest";

import { memoryDb, migration } from "./helpers";

// Lo mínimo de las migraciones anteriores que usan la 0038 y la 0042: usuarios
// con saldo, directo, libro de puntos y un points_move que mueve el saldo.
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

describe("0049 · predicciones en el chat", () => {
  let db: ReturnType<typeof memoryDb>;
  let request = 0;

  const one = async <T>(sql: string, params: unknown[] = []) => (await db.query<{ r: T }>(sql, params)).rows[0].r;
  const balance = (userId: number) =>
    one<number>("SELECT total_points - used_points r FROM users WHERE id = $1", [userId]);
  const requestId = () => `chat-msg-${String(++request).padStart(6, "0")}`;

  beforeEach(async () => {
    db = memoryDb();
    await db.exec(BASE);
    await db.exec(migration("0038_stream_predictions.sql"));
    await db.exec(migration("0042_classic_predictions.sql"));
    await db.exec(`
      INSERT INTO users (id, username, kick_username, total_points) VALUES
        (1, 'ana', 'ana_kick', 10000), (2, 'pepe', NULL, 10000), (3, 'luis', 'luis_k', 10000), (4, 'eva', 'eva_k', 177);
      INSERT INTO stream_sessions (started_at, day) VALUES (${NOW} - 600, (now() AT TIME ZONE 'Europe/Andorra')::date);
    `);
  });

  /** Aplica la 0049 (dos veces: se puede repetir). */
  const migrate = async () => {
    await db.exec(migration("0049_predictions_chat.sql"));
    await db.exec(migration("0049_predictions_chat.sql"));
  };
  const create = (options: string[], extra = "'manual', NULL") =>
    one<{ ok: boolean; id: number }>(
      `SELECT classic_prediction_create_options('¿Cuánto sacamos?', $1::jsonb, ${extra}, 10, 100000, 'admin') r`,
      [JSON.stringify(options)]
    );
  const bet = (userId: number, id: number, option: number, amount: number | null, all = false) =>
    one<Record<string, unknown>>("SELECT classic_prediction_bet_option($1, $2, $3, $4, $5, $6) r", [
      userId, id, option, amount, requestId(), all,
    ]);

  it("las predicciones de dos opciones de antes se convierten sin perder nada", async () => {
    const old = await one<{ id: number }>(
      "SELECT classic_prediction_create('¿Sale el bonus?', 'Sí', 'No', 'manual', NULL, 10, 100000, 'admin') r"
    );
    await db.query("SELECT classic_prediction_bet(1, $1, 'a', 300, 'old-request-0001')", [old.id]);
    await db.query("SELECT classic_prediction_bet(2, $1, 'b', 700, 'old-request-0002')", [old.id]);
    await migrate();

    const row = (await db.query<Record<string, unknown>>(
      "SELECT options, pools, bettors, winner_index FROM classic_predictions WHERE id = $1", [old.id]
    )).rows[0];
    expect(row).toEqual({ options: ["Sí", "No"], pools: [300, 700], bettors: [1, 1], winner_index: null });
    const bets = (await db.query("SELECT user_id, side, option_index FROM classic_prediction_bets ORDER BY user_id")).rows;
    expect(bets).toEqual([{ user_id: 1, side: "a", option_index: 0 }, { user_id: 2, side: "b", option_index: 1 }]);

    // La llamada de antes ('b') sigue resolviendo y pagando.
    const result = await one<Record<string, unknown>>("SELECT classic_prediction_resolve($1, 'b', 'admin') r", [old.id]);
    expect(result).toMatchObject({ winner: "b", winnerIndex: 1, paid: 1000, winners: 1 });
    expect(await balance(2)).toBe(10000 - 700 + 1000);
    expect(await balance(1)).toBe(10000 - 300);
  });

  it("las llamadas de antes (dos opciones, lado a/b) siguen funcionando después de migrar", async () => {
    await migrate();
    const created = await one<{ id: number }>(
      "SELECT classic_prediction_create('¿Sale el bonus?', 'Sí', 'No', 'manual', NULL, 10, 100000, 'admin') r"
    );
    const result = await one<Record<string, unknown>>(
      "SELECT classic_prediction_bet(1, $1, 'a', 200, 'old-request-0003') r", [created.id]
    );
    expect(result).toMatchObject({ side: "a", option: 0, amount: 200, poolA: 200, poolB: 0, pools: [200, 0] });
    await expect(db.query("SELECT classic_prediction_bet(1, $1, 'c', 200, 'old-request-0004')", [created.id]))
      .rejects.toThrow(/INVALID_BET/);
  });

  it("de 2 a 6 opciones, sin repetir y sin textos vacíos", async () => {
    await migrate();
    expect((await create(["A", "B", "C", "D", "E", "F"])).ok).toBe(true);
    for (const options of [["Solo una"], ["1", "2", "3", "4", "5", "6", "7"], ["Sí", "sí"], ["Sí", " "]]) {
      await expect(create(options), JSON.stringify(options)).rejects.toThrow(/INVALID_PREDICTION/);
    }
  });

  it("reparto con 4 opciones: el bote entero para los de la ganadora, en proporción", async () => {
    await migrate();
    const { id } = await create(["0 - 11.000", "11.001 - 23.000", "23.001 - 35.000", "+35.001"]);
    await bet(1, id, 2, 300); // C
    await bet(2, id, 2, 100); // C
    await bet(3, id, 0, 500); // A
    await bet(4, id, 3, 99);  // D
    const json = await one<{ options: Array<{ text: string; pool: number; bettors: number }> }>(
      "SELECT classic_prediction_overlay(60) r"
    );
    expect(json.options.map((o) => [o.pool, o.bettors])).toEqual([[500, 1], [0, 0], [400, 2], [99, 1]]);

    const result = await one<Record<string, unknown>>("SELECT classic_prediction_resolve_option($1, 2, 'admin') r", [id]);
    // Bote 999. ana: floor(300 × 999 / 400) = 749; pepe: floor(100 × 999 / 400) = 249.
    expect(result).toMatchObject({ winner: "c", winnerIndex: 2, winners: 2, paid: 998, total: 999, refunded: false });
    expect(await balance(1)).toBe(10000 - 300 + 749);
    expect(await balance(2)).toBe(10000 - 100 + 249);
    expect(await balance(3)).toBe(10000 - 500);
    expect(await balance(4)).toBe(177 - 99);
    // Repetir no paga dos veces.
    await db.query("SELECT classic_prediction_resolve_option($1, 2, 'admin')", [id]);
    expect(await balance(1)).toBe(10000 - 300 + 749);
  });

  it("si nadie acierta, o si se anula, se devuelve todo", async () => {
    await migrate();
    const first = await create(["A", "B", "C"]);
    await bet(1, first.id, 0, 400);
    await bet(2, first.id, 1, 250);
    const result = await one<Record<string, unknown>>(
      "SELECT classic_prediction_resolve_option($1, 2, 'admin') r", [first.id]
    );
    expect(result).toMatchObject({ refunded: true, paid: 0, winners: 0 });
    expect([await balance(1), await balance(2)]).toEqual([10000, 10000]);

    const second = await create(["A", "B", "C"]);
    await bet(3, second.id, 2, 900);
    await db.query("SELECT classic_prediction_cancel($1, 'admin', 'admin')", [second.id]);
    expect(await balance(3)).toBe(10000);
  });

  it("una opción por persona: se puede añadir a la misma, no cambiar", async () => {
    await migrate();
    const { id } = await create(["A", "B", "C"]);
    await bet(1, id, 1, 100);
    expect(await bet(1, id, 1, 50)).toMatchObject({ amount: 150, added: 50, pools: [0, 150, 0] });
    await expect(bet(1, id, 2, 50)).rejects.toThrow(/SIDE_LOCKED/);
    await expect(bet(1, id, 3, 50)).rejects.toThrow(/INVALID_BET/); // no hay opción D
  });

  it("«all» pone todo el saldo, sin pasar del máximo de la predicción", async () => {
    await migrate();
    const { id } = await create(["A", "B"]);
    expect(await bet(4, id, 0, null, true)).toMatchObject({ added: 177, balance: 0 });
    await expect(bet(4, id, 0, null, true)).rejects.toThrow(/INSUFFICIENT_POINTS/);

    const capped = await one<{ id: number }>(
      "SELECT classic_prediction_create_options('Con tope', '[\"A\",\"B\"]'::jsonb, 'manual', NULL, 10, 500, 'admin') r"
    );
    expect(await bet(1, capped.id, 1, null, true)).toMatchObject({ added: 500, balance: 9500 });
  });

  it("!bet va a la última abierta; sin ninguna abierta, NO_PREDICTION; el mismo mensaje no cobra dos veces", async () => {
    await migrate();
    await expect(db.query("SELECT classic_prediction_chat_bet(1, 0, 100, 'kick-msg-00000001', false)"))
      .rejects.toThrow(/NO_PREDICTION/);
    const older = await create(["A", "B"]);
    const newer = await create(["A", "B", "C"]);
    const first = await one<Record<string, unknown>>(
      "SELECT classic_prediction_chat_bet(1, 2, 100, 'kick-msg-00000002', false) r"
    );
    expect(first).toMatchObject({ predictionId: newer.id, option: 2, added: 100 });
    const again = await one<Record<string, unknown>>(
      "SELECT classic_prediction_chat_bet(1, 2, 100, 'kick-msg-00000002', false) r"
    );
    expect(again).toMatchObject({ duplicate: true, added: 0 });
    expect(await balance(1)).toBe(9900);

    // Cerrada la nueva, !bet pasa a la anterior que sigue abierta.
    await db.query("SELECT classic_prediction_lock($1, 'admin')", [newer.id]);
    const next = await one<Record<string, unknown>>(
      "SELECT classic_prediction_chat_bet(2, 1, 100, 'kick-msg-00000003', false) r"
    );
    expect(next).toMatchObject({ predictionId: older.id });
  });

  it("el overlay enseña la abierta; después el resultado; y nada cuando no hay", async () => {
    await migrate();
    expect(await one("SELECT classic_prediction_overlay(60) r")).toBeNull();
    const { id } = await create(["A", "B", "C"]);
    await bet(1, id, 0, 100);
    expect(await one("SELECT classic_prediction_overlay(60) r")).toMatchObject({ id, status: "open", votable: true });
    await db.query("SELECT classic_prediction_lock($1, 'admin')", [id]);
    expect(await one("SELECT classic_prediction_overlay(60) r")).toMatchObject({ status: "locked", votable: false });
    await db.query("SELECT classic_prediction_resolve_option($1, 0, 'admin')", [id]);
    expect(await one("SELECT classic_prediction_overlay(60) r")).toMatchObject({ status: "resolved", winnerIndex: 0, winner: "a" });
    // Pasado el minuto del resultado, ya no se enseña.
    await db.exec(`UPDATE classic_predictions SET resolved_at = ${NOW} - 120`);
    expect(await one("SELECT classic_prediction_overlay(60) r")).toBeNull();
  });

  it("las plantillas admiten 2 a 6 opciones y se abren solas en el directo", async () => {
    await migrate();
    await db.query(
      "SELECT classic_prediction_template_save_options(NULL, '¿Cuántos bonus hoy?', '[\"0-2\",\"3-5\",\"6+\"]'::jsonb, 10, 1000, true, 0)"
    );
    expect(await one<number>("SELECT classic_prediction_sync() r")).toBe(1);
    const row = (await db.query<Record<string, unknown>>(
      "SELECT options, pools, bettors, option_a, option_b, lock_mode FROM classic_predictions"
    )).rows[0];
    expect(row).toEqual({ options: ["0-2", "3-5", "6+"], pools: [0, 0, 0], bettors: [0, 0, 0], option_a: "0-2", option_b: "3-5", lock_mode: "stream" });
  });

  it("!paga vota en la predicción de número abierta, una vez por persona, y el overlay lo enseña", async () => {
    await migrate();
    await expect(db.query("SELECT stream_prediction_chat_vote(1, 350)")).rejects.toThrow(/NO_PREDICTION/);
    const created = await one<{ id: number }>(
      "SELECT stream_prediction_create('¿Cuánto paga el bono?', 'number', NULL, 2500, 2, 'admin') r"
    );
    await db.exec(`INSERT INTO slots (name, provider, created_at, updated_at) VALUES ('Gates of Olympus', 'Pragmatic Play', ${NOW}, ${NOW})`);
    await db.query("UPDATE stream_predictions SET slot_id = (SELECT id FROM slots), slot_bet = 2 WHERE id = $1", [created.id]);

    expect(await one("SELECT stream_prediction_chat_vote(1, 290) r")).toMatchObject({ predictionId: created.id, unit: "€" });
    await db.query("SELECT stream_prediction_chat_vote(2, 350.5)");
    await db.query("SELECT stream_prediction_chat_vote(3, 120)");
    await expect(db.query("SELECT stream_prediction_chat_vote(1, 300)")).rejects.toThrow(/ALREADY_VOTED/);

    const open = await one<Record<string, unknown>>("SELECT stream_prediction_overlay(60) r");
    expect(open).toMatchObject({
      status: "open", unit: "€", winnerPoints: 2500, votes: 3, median: 290,
      slot: { name: "Gates of Olympus", provider: "Pragmatic Play", image: null, bet: 2 },
    });
    // Del más nuevo al más viejo, con el nombre del chat (o el de la web si no hay).
    expect((open.recent as Array<{ name: string; number: number }>).map((v) => [v.name, Number(v.number)]))
      .toEqual([["luis_k", 120], ["pepe", 350.5], ["ana_kick", 290]]);

    await db.query("SELECT stream_prediction_close($1)", [created.id]);
    await db.query("SELECT stream_prediction_resolve($1, NULL, 287.5)", [created.id]);
    const done = await one<Record<string, unknown>>("SELECT stream_prediction_overlay(60) r");
    expect(done).toMatchObject({ status: "resolved", result: 287.5, winner: { name: "ana_kick", number: 290 } });
    expect((done.closest as Array<{ name: string }>).map((v) => v.name)).toEqual(["ana_kick", "pepe", "luis_k"]);
    expect(await balance(1)).toBe(12500);
  });
});
