import { beforeEach, describe, expect, it } from "vitest";

import { WATCH_SCHEMA, memoryDb, migration } from "./helpers";

const NOW = "extract(epoch FROM now())::integer";

describe("0055 · el streamer puede lanzar lluvias sin directo", () => {
  let db: ReturnType<typeof memoryDb>;

  const one = async <T>(sql: string, params: unknown[] = []) => (await db.query<{ r: T }>(sql, params)).rows[0].r;
  /** Igual que la llama el back: con nombres; `p_allow_offline` solo si es la del streamer. */
  const rain = (points: number, issuer: string, allowOffline?: boolean) =>
    one<Record<string, unknown>>(
      allowOffline === undefined
        ? "SELECT economy_grant_stream_points(p_points => $1, p_daily_cap => 2000, p_window_seconds => 600, p_bigwin_from => 200, p_maxwin_from => 1000, p_issuer_platform => 'streamdeck', p_issuer_id => $2, p_event_id => NULL) r"
        : "SELECT economy_grant_stream_points(p_points => $1, p_daily_cap => 2000, p_window_seconds => 600, p_bigwin_from => 200, p_maxwin_from => 1000, p_issuer_platform => 'streamdeck', p_issuer_id => $2, p_event_id => NULL, p_allow_offline => $3) r",
      allowOffline === undefined ? [points, issuer] : [points, issuer, allowOffline]
    );
  const goLive = () => db.exec(`INSERT INTO stream_sessions (platform, started_at) VALUES ('kick', ${NOW} - 5000)`);

  beforeEach(async () => {
    db = memoryDb();
    await db.exec(WATCH_SCHEMA);
    await db.exec("INSERT INTO users (id, twitch_id, is_banned) VALUES (1, 'tw1', false), (2, 'tw2', true)");
    await db.exec(migration("0048_stream_points.sql"));
    await db.exec(migration("0054_watch_presence.sql"));
    await db.exec(migration("0055_lluvia_streamer_sin_directo.sql"));
    await db.exec(migration("0055_lluvia_streamer_sin_directo.sql")); // se puede aplicar dos veces
  });

  it("queda una sola función: la llamada de siempre (8 parámetros) sigue funcionando", async () => {
    expect(await one<number>("SELECT count(*)::int r FROM pg_proc WHERE proname = 'economy_grant_stream_points'")).toBe(1);
    expect(await rain(50, "a")).toMatchObject({ ok: false, reason: "NOT_LIVE" });
  });

  it("sin directo: los demás siguen rechazados; el streamer la lanza, sale en la lista y no la cobra nadie", async () => {
    expect(await rain(50, "mod", false)).toMatchObject({ ok: false, reason: "NOT_LIVE" });
    expect(await one<number>("SELECT count(*)::int r FROM rain_events")).toBe(0);

    expect(await rain(300, "streamdeck", true)).toMatchObject({ ok: true, live: false, recipients: 0, points: 300, kind: "bigwin", left: 2000 });
    expect((await db.query("SELECT kind, points, recipients, stream_session_id FROM rain_events")).rows).toEqual([
      { kind: "bigwin", points: 300, recipients: 0, stream_session_id: null },
    ]);
    expect((await db.query("SELECT * FROM moves")).rows).toEqual([]);
  });

  it("las lluvias sin directo que no cobró nadie no gastan el tope; las del directo sí", async () => {
    await rain(1500, "a", true);
    await rain(1500, "b", true);
    await goLive();
    await one("SELECT watch_presence_chat(1, 'kick') r");
    await one("SELECT watch_presence_chat(2, 'kick') r"); // baneado
    expect(await rain(1500, "c", true)).toMatchObject({ ok: true, live: true, recipients: 1, points: 1500, left: 500 });
    expect((await db.query("SELECT user_id, amount FROM moves")).rows).toEqual([{ user_id: 1, amount: 1500 }]);
    expect(await rain(1000, "d", false)).toMatchObject({ ok: true, points: 500, left: 0 });
    expect(await rain(50, "e", true)).toMatchObject({ ok: false, reason: "DAILY_CAP" });
    // El panel enseña la misma cuenta.
    expect(await one<number>("SELECT stream_points_given_today() r")).toBe(2000);
  });

  it("doble pulsación y reintentos: igual que antes, también sin directo", async () => {
    expect(await rain(50, "sd", true)).toMatchObject({ ok: true });
    expect(await rain(50, "sd", true)).toMatchObject({ ok: false, reason: "TOO_FAST" });
    const withId = () =>
      one<Record<string, unknown>>(
        "SELECT economy_grant_stream_points(50, 2000, 600, 200, 1000, 'kick', 'x', 'kick:m1', true) r"
      );
    expect(await withId()).toMatchObject({ ok: true, duplicate: false });
    expect(await withId()).toMatchObject({ ok: true, duplicate: true, live: false });
  });
});
