import { beforeEach, describe, expect, it } from "vitest";

import { memoryDb, migration } from "./helpers";

// Lo mínimo de las migraciones anteriores que usan los tres repartos: usuarios,
// directo, minutos, racha, libro de puntos (normal y VIP) y lluvias.
const SCHEMA = `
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
const NOW = "extract(epoch FROM now())::integer";

describe("0054 · un mensaje activa y se cobra mientras sigues en el directo", () => {
  let db: ReturnType<typeof memoryDb>;

  const one = async <T>(sql: string, params: unknown[] = []) => (await db.query<{ r: T }>(sql, params)).rows[0].r;
  const present = async () =>
    (await db.query<{ user_id: number }>(`SELECT user_id FROM watch_present_users(${NOW}) ORDER BY user_id`)).rows.map((r) => r.user_id);
  const chat = (userId: number, platform = "kick") => one<boolean>("SELECT watch_presence_chat($1, $2) r", [userId, platform]);
  const heartbeat = (userId: number, platform = "kick") =>
    one<{ live: boolean; active: boolean; counted: boolean }>("SELECT watch_presence_heartbeat($1, $2) r", [userId, platform]);
  const goLive = (ago = 1000, platform = "kick") =>
    db.exec(`INSERT INTO stream_sessions (platform, started_at) VALUES ('${platform}', ${NOW} - ${ago})`);
  /** Hace como si el último mensaje de alguien fuera de hace `seconds`. */
  const age = (userId: number, column: string, seconds: number) =>
    db.exec(`UPDATE watch_presence SET ${column} = ${NOW} - ${seconds} WHERE user_id = ${userId}`);
  /** Paga un minuto (el minuto es único: para repetirlo se olvida el anterior). */
  const tick = async () => {
    await db.exec("DELETE FROM watch_ticks");
    return one<{ ok: boolean; paid: number; points: number }>("SELECT economy_watch_tick(10, 900, 20) r");
  };

  beforeEach(async () => {
    db = memoryDb();
    await db.exec(SCHEMA);
    await db.exec(`
      INSERT INTO users (id, twitch_id, is_banned, is_verified, verified_casinos) VALUES
        (1, 'tw1', false, true, 1), (2, 'tw2', false, false, 0), (3, 'tw3', true, false, 0), (4, NULL, false, false, 0);
      INSERT INTO legal_pages VALUES
        ('bases', 'Los puntos se ganan viendo el directo y participando en el chat. Fin.'),
        ('terminos', 'Última actualización: 25 de noviembre de 2026.\n\n3. Puntos. Se obtienen viendo los directos de MateoZ y participando en el chat, y con las actividades de la web.'),
        ('otra', 'Última actualización: 1 de enero de 2026. Nada.');
    `);
    await db.exec(migration("0048_stream_points.sql"));
    await db.exec(migration("0054_watch_presence.sql"));
    await db.exec(migration("0054_watch_presence.sql")); // se puede aplicar dos veces
  });

  it("sin directo, escribir no activa nada y no cobra nadie", async () => {
    expect(await chat(1)).toBe(false);
    expect(await heartbeat(1)).toEqual({ live: false, active: false, counted: false });
    expect(await present()).toEqual([]);
    expect(await one<{ ok: boolean; reason: string }>("SELECT economy_watch_tick(10, 900, 20) r")).toMatchObject({ ok: false, reason: "NOT_LIVE" });
  });

  it("el primer mensaje activa; sin haber escrito, ni la extensión ni la lista de Twitch cuentan", async () => {
    await goLive();
    // Nadie ha escrito todavía.
    expect(await heartbeat(1)).toEqual({ live: true, active: false, counted: false });
    expect(await one<number>("SELECT watch_presence_twitch(ARRAY['tw1','tw2']) r")).toBe(0);
    expect(await present()).toEqual([]);

    expect(await chat(1)).toBe(true);
    expect(await present()).toEqual([1]);
    expect(await one<Record<string, unknown>>("SELECT watch_presence_status(1) r")).toMatchObject({ live: true, active: true, earning: true });
    expect(await one<Record<string, unknown>>("SELECT watch_presence_status(2) r")).toMatchObject({ live: true, active: false, earning: false });
  });

  it("Kick sin extensión: cada mensaje da 60 minutos y escribir otra vez los renueva", async () => {
    await goLive(8000);
    await chat(1, "kick");
    await age(1, "chat_at", 59 * 60);
    expect(await present()).toEqual([1]);
    await age(1, "chat_at", 61 * 60);
    expect(await present()).toEqual([]);
    await chat(1, "kick"); // vuelve a escribir
    expect(await present()).toEqual([1]);
  });

  it("con la extensión no hace falta volver a escribir: el latido de cada minuto mantiene el cobro", async () => {
    await goLive(20000);
    await chat(1, "kick");
    await age(1, "chat_at", 3 * 3600); // escribió hace tres horas
    expect(await present()).toEqual([]);

    expect(await heartbeat(1, "kick")).toEqual({ live: true, active: true, counted: true });
    expect(await present()).toEqual([1]);
    // Dos latidos seguidos no cuentan dos veces.
    expect(await heartbeat(1, "kick")).toEqual({ live: true, active: true, counted: false });
    // Si la extensión deja de latir (pestaña oculta, vídeo parado), deja de cobrar.
    await age(1, "heartbeat_at", 120);
    expect(await present()).toEqual([]);
    await expect(db.query("SELECT watch_presence_heartbeat(1, 'youtube')")).rejects.toThrow(/INVALID_PLATFORM/);
  });

  it("Twitch sin extensión: cobra mientras sale en la lista de conectados al chat", async () => {
    await goLive(20000, "twitch");
    await chat(2, "twitch");
    await chat(4, "kick");
    await age(2, "chat_at", 2 * 3600);
    await age(4, "chat_at", 2 * 3600);
    expect(await present()).toEqual([]);

    // El servidor lee la lista: está el 2 (y el 1, que no ha escrito: no cuenta).
    expect(await one<number>("SELECT watch_presence_twitch(ARRAY['tw1','tw2']) r")).toBe(1);
    expect(await present()).toEqual([2]);
    // Se va del chat: en la siguiente lectura ya no sale y deja de cobrar.
    await age(2, "twitch_seen_at", 200);
    await db.query("SELECT watch_presence_twitch(ARRAY['tw1'])");
    expect(await present()).toEqual([]);
  });

  it("en Twitch, un mensaje vale 60 minutos solo mientras no se pueda leer la lista de conectados", async () => {
    await goLive(20000, "twitch");
    await chat(2, "twitch");
    await age(2, "chat_at", 30 * 60);
    // La lista no se ha podido leer nunca: vale el mensaje, como en Kick.
    expect(await present()).toEqual([2]);
    // Ya se lee la lista y no está en ella: su mensaje de hace media hora no basta.
    await db.query("SELECT watch_presence_twitch(ARRAY['tw1'])");
    expect(await present()).toEqual([]);
    // Recién escrito cuenta siempre, hasta que la lista lo recoja.
    await chat(2, "twitch");
    expect(await present()).toEqual([2]);
  });

  it("al empezar otro directo hay que volver a escribir; un corte corto no cuenta como otro directo", async () => {
    await goLive(5000);
    await chat(1);
    await heartbeat(1);
    expect(await present()).toEqual([1]);

    // Corte de 5 minutos y vuelve: sigue siendo el mismo directo.
    await db.exec(`UPDATE stream_sessions SET ended_at = ${NOW} - 400`);
    await goLive(100);
    expect(await one<number>(`SELECT ${NOW} - economy_stream_run_start() r`)).toBeGreaterThanOrEqual(4999);
    expect(await present()).toEqual([1]);

    // Acaba y, horas después, empieza otro directo: nadie está activado.
    await db.exec(`UPDATE stream_sessions SET started_at = started_at - 30000, ended_at = ${NOW} - 20000`);
    await goLive(60);
    expect(await present()).toEqual([]);
    expect(await heartbeat(1)).toEqual({ live: true, active: false, counted: false });
    await chat(1);
    expect(await present()).toEqual([1]);
    // Y el latido del directo anterior no se arrastra.
    expect(await one<number | null>("SELECT heartbeat_at r FROM watch_presence WHERE user_id = 1")).toBeNull();
  });

  it("con varias vías a la vez se paga una sola vez por minuto; los baneados no cobran", async () => {
    await goLive(5000, "twitch");
    await chat(1, "twitch");
    await heartbeat(1, "twitch");
    await db.query("SELECT watch_presence_twitch(ARRAY['tw1'])");
    await chat(3, "kick"); // baneado
    await chat(4, "kick");

    expect(await tick()).toMatchObject({ ok: true, paid: 2, points: 20 });
    const moves = (await db.query("SELECT user_id, amount, kind FROM moves ORDER BY user_id")).rows;
    expect(moves).toEqual([{ user_id: 1, amount: 10, kind: "watch" }, { user_id: 4, amount: 10, kind: "watch" }]);
    // El mismo minuto no se paga dos veces.
    expect(await one<{ duplicate: boolean; paid: number }>("SELECT economy_watch_tick(10, 900, 20) r")).toMatchObject({ duplicate: true, paid: 0 });
  });

  it("la ventana de chat de antes ya no decide: haber escrito hace 5 minutos en otro directo no cobra", async () => {
    await goLive(60);
    await db.exec(`INSERT INTO chat_activity VALUES (2, ${NOW} - 300)`); // actividad vieja, sin activar este directo
    expect(await tick()).toMatchObject({ ok: true, paid: 0 });
  });

  it("los minutos para la racha y la caja se siguen contando sobre los minutos cobrados", async () => {
    await goLive(5000);
    await chat(4);
    await db.exec(`INSERT INTO user_watch_days VALUES (4, (now() AT TIME ZONE 'Europe/Andorra')::date, 19)`);
    await tick(); // minuto 20: sube la racha y cobra el día 1
    expect(await one<number>("SELECT minutes r FROM user_watch_days WHERE user_id = 4")).toBe(20);
    expect(await one<number>("SELECT current_streak r FROM user_streaks WHERE user_id = 4")).toBe(1);
    const kinds = (await db.query<{ kind: string; amount: number }>("SELECT kind, amount FROM moves WHERE user_id = 4 ORDER BY kind")).rows;
    expect(kinds).toEqual([{ kind: "streak", amount: 50 }, { kind: "watch", amount: 10 }]);
  });

  it("los puntos VIP por minuto siguen la misma regla (solo verificados)", async () => {
    await goLive(5000);
    await chat(1); // verificado
    await chat(2); // sin verificar
    expect(await one<{ paid: number; points: number }>("SELECT vip_watch_tick(10, 15, 20, 900) r")).toMatchObject({ paid: 1, points: 10 });
    await age(1, "chat_at", 2 * 3600);
    await db.exec("DELETE FROM vip_transactions");
    expect(await one<{ paid: number }>("SELECT vip_watch_tick(10, 15, 20, 900) r")).toMatchObject({ paid: 0 });
  });

  it("la lluvia la cobra quien está sumando puntos en ese momento, y respeta el tope diario", async () => {
    await goLive(5000);
    await chat(1);
    await age(1, "chat_at", 40 * 60); // escribió hace 40 min (antes no cobraba: la ventana era de 10)
    await chat(3); // baneado
    await db.exec(`INSERT INTO chat_activity VALUES (2, ${NOW} - 60)`); // escribió, pero no activó este directo
    const rain = (points: number, issuer: string) =>
      one<Record<string, unknown>>("SELECT economy_grant_stream_points($1, 2000, 600, 200, 1000, 'streamdeck', $2, NULL) r", [points, issuer]);

    expect(await rain(1500, "a")).toMatchObject({ ok: true, recipients: 1, points: 1500, left: 500 });
    expect((await db.query("SELECT user_id, amount FROM moves")).rows).toEqual([{ user_id: 1, amount: 1500 }]);
    // Por encima del tope diario solo se da lo que queda; después, nada.
    expect(await rain(1000, "b")).toMatchObject({ ok: true, points: 500, left: 0 });
    expect(await rain(50, "c")).toMatchObject({ ok: false, reason: "DAILY_CAP" });
  });

  it("cambia la frase de los textos legales guardados (y su fecha) y no toca los demás", async () => {
    const rows = (await db.query<{ slug: string; body: string }>("SELECT slug, body FROM legal_pages ORDER BY slug")).rows;
    const presence = "la permanencia se comprueba con la extensión, la lista de conectados de Twitch o un mensaje por hora";
    expect(rows).toEqual([
      { slug: "bases", body: `Los puntos se ganan viendo el directo tras escribir al menos un mensaje en el chat; ${presence}. Fin.` },
      { slug: "otra", body: "Última actualización: 1 de enero de 2026. Nada." },
      {
        slug: "terminos",
        body:
          "Última actualización: 1 de diciembre de 2026.\n\n3. Puntos. Se obtienen viendo los directos de MateoZ tras escribir al menos un mensaje " +
          `en el chat (${presence}), y con las actividades de la web.`,
      },
    ]);
  });
});
