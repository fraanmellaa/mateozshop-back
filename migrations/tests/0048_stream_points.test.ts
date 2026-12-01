import { beforeEach, describe, expect, it } from "vitest";

import { memoryDb, migration } from "./helpers";

// Lo mínimo que usa la función: las tablas de las migraciones 0021 y 0037 y un
// points_move que solo apunta el movimiento.
const SCHEMA = `
CREATE TABLE users (id integer PRIMARY KEY, is_banned boolean DEFAULT false);
CREATE TABLE chat_activity (user_id integer PRIMARY KEY, last_chat_at integer NOT NULL);
CREATE TABLE stream_sessions (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, started_at integer NOT NULL, ended_at integer);
CREATE TABLE rain_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('lluvia', 'bigwin', 'maxwin')),
  points integer NOT NULL, window_seconds integer NOT NULL,
  issuer_platform text, issuer_id text, event_id text UNIQUE,
  stream_session_id bigint, stream_started_at integer NOT NULL,
  recipients integer NOT NULL DEFAULT 0, total_points bigint NOT NULL DEFAULT 0,
  created_at integer NOT NULL
);
CREATE TABLE moves (user_id integer, amount integer, kind text, key text UNIQUE);
CREATE FUNCTION points_move(p_user_id integer, p_amount integer, p_op text, p_kind text,
  p_ref_type text DEFAULT NULL, p_ref_id text DEFAULT NULL, p_idempotency_key text DEFAULT NULL, p_meta jsonb DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO moves VALUES (p_user_id, p_amount, p_kind, p_idempotency_key);
  RETURN p_amount;
END $$;
`;

type Result = { ok: boolean; reason?: string; kind?: string; points?: number; recipients?: number; left?: number; duplicate?: boolean };

describe("0048 · economy_grant_stream_points", () => {
  let db: ReturnType<typeof memoryDb>;
  let issuer = 0;

  /** Reparte `points` con tope 2.000, ventana de 10 min y umbrales 200 / 1.000. */
  const grant = async (points: number, opts: { issuer?: string; eventId?: string | null } = {}) =>
    (
      await db.query<{ r: Result }>(
        "SELECT economy_grant_stream_points($1, 2000, 600, 200, 1000, 'streamdeck', $2, $3) r",
        // Un emisor distinto por reparto, salvo que el test quiera el mismo.
        [points, opts.issuer ?? `e${++issuer}`, opts.eventId ?? null]
      )
    ).rows[0].r;
  const now = "extract(epoch FROM now())::integer";

  beforeEach(async () => {
    db = memoryDb();
    await db.exec(SCHEMA);
    await db.exec(migration("0048_stream_points.sql"));
    await db.exec(migration("0048_stream_points.sql")); // se puede aplicar dos veces
    await db.exec(`
      INSERT INTO users VALUES (1, false), (2, false), (3, true), (4, false);
      INSERT INTO chat_activity VALUES (1, ${now} - 60), (2, ${now} - 300), (3, ${now} - 30), (4, ${now} - 3600);
    `);
  });

  const goLive = () => db.exec(`INSERT INTO stream_sessions (started_at) VALUES (${now} - 1000)`);

  it("sin directo no reparte nada", async () => {
    expect(await grant(50)).toMatchObject({ ok: false, reason: "NOT_LIVE" });
    expect((await db.query("SELECT 1 FROM rain_events")).rows).toHaveLength(0);
  });

  it("paga a quien escribió en la ventana anterior: ni baneados ni quien escribió hace una hora", async () => {
    await goLive();
    expect(await grant(50)).toMatchObject({ ok: true, kind: "lluvia", points: 50, recipients: 2, left: 1950 });
    const moves = (await db.query<{ user_id: number; amount: number; kind: string }>("SELECT user_id, amount, kind FROM moves ORDER BY user_id")).rows;
    expect(moves).toEqual([
      { user_id: 1, amount: 50, kind: "rain" },
      { user_id: 2, amount: 50, kind: "rain" },
    ]);
  });

  it("el tipo sale de la cantidad: menos de 200 lluvia, de 200 a 999 big win, 1.000 o más max win", async () => {
    await goLive();
    expect((await grant(199)).kind).toBe("lluvia");
    expect((await grant(200)).kind).toBe("bigwin");
    expect((await grant(999)).kind).toBe("bigwin");
    await db.exec("DELETE FROM rain_events");
    expect((await grant(1000)).kind).toBe("maxwin");
    const kinds = (await db.query<{ kind: string }>("SELECT DISTINCT kind FROM moves ORDER BY kind")).rows.map((x) => x.kind);
    expect(kinds).toEqual(["bigwin", "maxwin", "rain"]);
  });

  it("tope diario: da solo lo que queda y, sin nada, rechaza sin apuntar", async () => {
    await goLive();
    expect(await grant(1500)).toMatchObject({ ok: true, points: 1500, left: 500 });
    // Pide 1.000 y solo quedan 500: da 500, que ya no es un max win.
    expect(await grant(1000)).toMatchObject({ ok: true, points: 500, kind: "bigwin", left: 0 });
    expect(await grant(20)).toMatchObject({ ok: false, reason: "DAILY_CAP", left: 0 });
    expect((await db.query("SELECT 1 FROM rain_events")).rows).toHaveLength(2);
    const total = (await db.query<{ s: string }>("SELECT sum(amount) s FROM moves WHERE user_id = 1")).rows[0].s;
    expect(Number(total)).toBe(2000);
  });

  it("lo repartido ayer no cuenta para el tope de hoy", async () => {
    await goLive();
    await db.exec(`INSERT INTO rain_events (kind, points, window_seconds, stream_started_at, created_at)
                   VALUES ('maxwin', 2000, 600, 0, ${now} - 2 * 86400)`);
    expect(await grant(2000)).toMatchObject({ ok: true, points: 2000, left: 0 });
  });

  it("el mismo aviso dos veces no paga dos veces", async () => {
    await goLive();
    const first = await grant(50, { eventId: "kick:abc" });
    const again = await grant(50, { eventId: "kick:abc", issuer: "otro" });
    expect(first).toMatchObject({ ok: true, duplicate: false });
    expect(again).toMatchObject({ ok: true, duplicate: true, points: 50, recipients: 2 });
    expect((await db.query("SELECT 1 FROM moves")).rows).toHaveLength(2);
  });

  it("doble pulsación del mismo emisor: la segunda se rechaza", async () => {
    await goLive();
    expect((await grant(50, { issuer: "streamdeck" })).ok).toBe(true);
    expect(await grant(50, { issuer: "streamdeck" })).toMatchObject({ ok: false, reason: "TOO_FAST" });
  });

  it("rechaza cantidades y ajustes sin sentido", async () => {
    await goLive();
    await expect(grant(0)).rejects.toThrow(/INVALID_ECONOMY_CONFIG/);
    await expect(grant(-5)).rejects.toThrow(/INVALID_ECONOMY_CONFIG/);
  });
});
