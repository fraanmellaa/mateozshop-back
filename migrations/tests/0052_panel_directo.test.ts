import { beforeEach, describe, expect, it } from "vitest";

import { memoryDb, migration } from "./helpers";

// Lo mínimo de las migraciones anteriores (igual que en los tests de la 0049 y la 0051).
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

describe("0052 · panel del directo", () => {
  let db: ReturnType<typeof memoryDb>;
  const one = async <T>(sql: string, params: unknown[] = []) => (await db.query<{ r: T }>(sql, params)).rows[0].r;

  beforeEach(async () => {
    db = memoryDb();
    await db.exec(BASE);
    await db.exec("CREATE TABLE rain_events (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, kind text, points integer NOT NULL, created_at integer NOT NULL)");
    await db.exec(migration("0038_stream_predictions.sql"));
    await db.exec(migration("0042_classic_predictions.sql"));
    await db.exec(migration("0049_predictions_chat.sql"));
    await db.exec(migration("0051_origin_vote_timer_discord.sql"));
    await db.exec(`
      INSERT INTO users (id, username, kick_username, twitch_username, total_points) VALUES
        (1, 'ana', 'ana_kick', NULL, 0), (2, 'pepe', NULL, NULL, 0), (3, 'luis', NULL, 'luis_tw', 0);
      INSERT INTO stream_sessions (started_at, day) VALUES (${NOW} - 600, (now() AT TIME ZONE 'Europe/Andorra')::date);
    `);
    // Dos veces: se puede repetir.
    await db.exec(migration("0052_panel_directo.sql"));
    await db.exec(migration("0052_panel_directo.sql"));
  });

  it("los mods: usuario único y en minúscula", async () => {
    await db.exec(`INSERT INTO panel_mods (usuario, password_hash, creado_en) VALUES ('pepe_mod', 'scrypt$x', ${NOW})`);
    expect((await db.query("SELECT activo, ultimo_acceso FROM panel_mods")).rows).toEqual([{ activo: true, ultimo_acceso: null }]);
    await expect(
      db.exec(`INSERT INTO panel_mods (usuario, password_hash, creado_en) VALUES ('pepe_mod', 'scrypt$y', ${NOW})`)
    ).rejects.toThrow(/uq_panel_mods_usuario|duplicate/);
    await expect(
      db.exec(`INSERT INTO panel_mods (usuario, password_hash, creado_en) VALUES ('Pepe Mod', 'scrypt$y', ${NOW})`)
    ).rejects.toThrow(/check/i);
  });

  it("cada acción deja su fila en panel_acciones", async () => {
    const first = await one<number>(
      `SELECT panel_accion_add('pepe_mod', 'mod', 'cerrar-bono', '{"id": 7}'::jsonb) r`
    );
    const second = await one<number>("SELECT panel_accion_add('mateoz', 'admin', 'lluvia', '{\"puntos\": 50}'::jsonb) r");
    expect(second).toBeGreaterThan(first);
    const rows = (await db.query("SELECT quien, rol, accion, datos, creado_en > 0 AS con_hora FROM panel_acciones ORDER BY id")).rows;
    expect(rows).toEqual([
      { quien: "pepe_mod", rol: "mod", accion: "cerrar-bono", datos: { id: 7 }, con_hora: true },
      { quien: "mateoz", rol: "admin", accion: "lluvia", datos: { puntos: 50 }, con_hora: true },
    ]);
    await expect(db.query("SELECT panel_accion_add('x', 'invitado', 'lluvia', '{}'::jsonb)")).rejects.toThrow(/INVALID_ACTION/);
    await expect(db.query("SELECT panel_accion_add('', 'mod', 'lluvia', '{}'::jsonb)")).rejects.toThrow(/INVALID_ACTION/);
  });

  it("login: al quinto fallo seguido, 15 minutos de bloqueo para ese usuario e IP", async () => {
    const key = "clave-de-prueba-usuario-ip";
    const fail = () => one<number>("SELECT panel_login_failed($1) r", [key]);
    const blocked = (k = key) => one<number>("SELECT panel_login_blocked($1) r", [k]);

    expect(await blocked()).toBe(0);
    for (let i = 0; i < 4; i++) expect(await fail()).toBe(0);
    expect(await blocked()).toBe(0);
    expect(await fail()).toBe(900);
    expect(await blocked()).toBeGreaterThan(890);
    expect(await blocked("otro-usuario-u-otra-ip")).toBe(0); // a los demás no les afecta

    // Pasados los 15 minutos puede volver a intentarlo.
    await db.exec(`UPDATE panel_login_intentos SET bloqueado_hasta = ${NOW} - 1`);
    expect(await blocked()).toBe(0);
  });

  it("login: entrar bien borra los fallos, y los de hace rato no cuentan como seguidos", async () => {
    const key = "clave-de-prueba-usuario-ip";
    const fail = () => one<number>("SELECT panel_login_failed($1) r", [key]);
    for (let i = 0; i < 4; i++) await fail();
    await db.query("SELECT panel_login_ok($1)", [key]);
    for (let i = 0; i < 4; i++) expect(await fail()).toBe(0); // vuelve a empezar de cero

    await db.exec(`UPDATE panel_login_intentos SET actualizado_en = ${NOW} - 1000`);
    expect(await fail()).toBe(0); // el quinto llega 16 minutos después: no bloquea
    expect(await one<number>("SELECT fallos r FROM panel_login_intentos WHERE clave = $1", [key])).toBe(1);
  });

  it("abrir el bono con 60 s pone closes_at = ahora + 60", async () => {
    const { id } = await one<{ id: number }>(
      "SELECT stream_prediction_create('¿Cuánto paga el bono?', 'number', NULL, 2500, 5, 'pepe_mod') r"
    );
    await db.query("SELECT stream_prediction_set_timer($1, 60)", [id]);
    const left = await one<number>(`SELECT closes_at - ${NOW} r FROM stream_predictions WHERE id = $1`, [id]);
    expect(left).toBeGreaterThanOrEqual(59);
    expect(left).toBeLessThanOrEqual(60);
  });

  it("la vista previa dice quién ganaría, con el mismo criterio que al pagar", async () => {
    const { id } = await one<{ id: number }>(
      "SELECT stream_prediction_create('¿Cuánto paga el bono?', 'number', NULL, 2500, 5, 'admin') r"
    );
    const preview = (euros: number) =>
      one<{ name: string; origin: string; number: number } | null>("SELECT stream_prediction_preview($1, $2) r", [id, euros]);
    expect(await preview(300)).toBeNull(); // sin votos

    await db.query("SELECT stream_prediction_vote($1, 1, NULL, 250, 'kick')", [id]);
    await db.query("SELECT stream_prediction_vote($1, 2, NULL, 350, 'discord')", [id]);
    await db.query("SELECT stream_prediction_vote($1, 3, NULL, 400, 'twitch')", [id]);
    expect(await preview(390)).toEqual({ name: "luis_tw", origin: "twitch", number: 400 });
    expect(await preview(300)).toEqual({ name: "ana_kick", origin: "kick", number: 250 }); // empate: quien votó antes
    await db.exec("UPDATE users SET is_banned = true WHERE id = 1");
    expect(await preview(300)).toEqual({ name: "pepe", origin: "discord", number: 350 }); // un baneado no gana

    // No ha cambiado nada, y al pagar gana el mismo.
    expect(await one<string>("SELECT status r FROM stream_predictions WHERE id = $1", [id])).toBe("open");
    await db.query("SELECT stream_prediction_close($1)", [id]);
    expect(await one<Record<string, unknown>>("SELECT stream_prediction_resolve($1, NULL, 300) r", [id])).toMatchObject({
      winnerUserId: 2,
    });
  });

  it("lo repartido hoy en lluvias: lo de ayer no cuenta", async () => {
    expect(await one<number>("SELECT stream_points_given_today() r")).toBe(0);
    await db.exec(`
      INSERT INTO rain_events (kind, points, created_at) VALUES
        ('lluvia', 50, ${NOW}), ('maxwin', 1200, ${NOW} - 5), ('lluvia', 700, ${NOW} - 2 * 86400);
    `);
    expect(await one<number>("SELECT stream_points_given_today() r")).toBe(1250);
  });
});
