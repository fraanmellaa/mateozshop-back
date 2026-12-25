import { beforeEach, describe, expect, it } from "vitest";

import { memoryDb, migration } from "./helpers";

// Lo mínimo de las tablas que tocan las tres funciones (columnas como en producción).
const BASE = `
CREATE TABLE giveaways (id integer PRIMARY KEY, title text NOT NULL, comments jsonb);
CREATE TABLE user_tiktok_videos (
  id integer PRIMARY KEY, user_id integer NOT NULL, video_id text NOT NULL,
  refresh_failures integer NOT NULL DEFAULT 0, unavailable_at integer, updated_at integer NOT NULL
);
CREATE TABLE app_settings (key text PRIMARY KEY, value jsonb NOT NULL, updated_at integer NOT NULL);
INSERT INTO giveaways VALUES (1, 'Sorteo con comentarios', '[{"created_at": 1, "message": "primero"}]'),
                             (2, 'Sorteo sin comentarios', NULL);
INSERT INTO user_tiktok_videos VALUES (1, 7, 'v1', 0, NULL, 0), (2, 7, 'v2', 2, NULL, 0);
`;

const GAP = 280;

describe("0072 escrituras atómicas", () => {
  let db: ReturnType<typeof memoryDb>;

  beforeEach(async () => {
    db = memoryDb();
    await db.exec(BASE);
    await db.exec(migration("0072_escrituras_atomicas.sql"));
  });

  const comment = async (id: number, message: string, at = 100) =>
    (
      await db.query<{ c: unknown[] | null }>(`SELECT giveaway_add_comment($1, $2::jsonb) AS c`, [
        id,
        JSON.stringify({ created_at: at, message }),
      ])
    ).rows[0].c;
  const fail = async (id: number, now = 500) =>
    (await db.query<{ f: number | null }>(`SELECT tiktok_video_refresh_failed($1, 3, $2) AS f`, [id, now])).rows[0].f;
  const claim = async (platform: string, index: number, now: number) =>
    (await db.query<{ ok: boolean }>(`SELECT chat_timer_claim($1, $2, $3, $4) AS ok`, [platform, index, GAP, now]))
      .rows[0].ok;
  const setting = async (key: string) =>
    (await db.query<{ value: Record<string, unknown> }>(`SELECT value FROM app_settings WHERE key = $1`, [key])).rows[0]
      ?.value;

  it("se puede aplicar dos veces sin error y sin tocar datos", async () => {
    await db.exec(migration("0072_escrituras_atomicas.sql"));
    const { rows } = await db.query<{ id: number; comments: unknown }>(`SELECT id, comments FROM giveaways ORDER BY id`);
    expect(rows).toEqual([
      { id: 1, comments: [{ created_at: 1, message: "primero" }] },
      { id: 2, comments: null },
    ]);
    expect(await comment(2, "tras reaplicar")).toEqual([{ created_at: 100, message: "tras reaplicar" }]);
  });

  describe("giveaway_add_comment", () => {
    it("añade al final de lo que hubiera y devuelve la lista guardada", async () => {
      expect(await comment(1, "segundo")).toEqual([
        { created_at: 1, message: "primero" },
        { created_at: 100, message: "segundo" },
      ]);
    });

    it("comments NULL o que no sea una lista empieza como lista vacía", async () => {
      expect(await comment(2, "nota")).toEqual([{ created_at: 100, message: "nota" }]);
      await db.exec(`UPDATE giveaways SET comments = '{"raro": true}' WHERE id = 2`);
      expect(await comment(2, "otra")).toEqual([{ created_at: 100, message: "otra" }]);
    });

    it("dos comentarios seguidos (admin y nota del ganador) quedan los dos", async () => {
      await Promise.all([comment(1, "del admin", 200), comment(1, "nota de entrega", 201)]);
      const { rows } = await db.query<{ comments: Array<{ message: string }> }>(
        `SELECT comments FROM giveaways WHERE id = 1`
      );
      expect(rows[0].comments.map((c) => c.message).sort()).toEqual(["del admin", "nota de entrega", "primero"]);
    });

    it("sorteo que no existe: NULL", async () => {
      expect(await comment(99, "nada")).toBeNull();
    });
  });

  describe("tiktok_video_refresh_failed", () => {
    it("suma un fallo sobre lo guardado y no marca nada hasta el máximo", async () => {
      expect(await fail(1)).toBe(1);
      expect(await fail(1)).toBe(2);
      const { rows } = await db.query(`SELECT refresh_failures, unavailable_at, updated_at FROM user_tiktok_videos WHERE id = 1`);
      expect(rows[0]).toEqual({ refresh_failures: 2, unavailable_at: null, updated_at: 500 });
    });

    it("al llegar al máximo lo da por no disponible", async () => {
      expect(await fail(2, 900)).toBe(3);
      const { rows } = await db.query(`SELECT refresh_failures, unavailable_at FROM user_tiktok_videos WHERE id = 2`);
      expect(rows[0]).toEqual({ refresh_failures: 3, unavailable_at: 900 });
    });

    it("dos refrescos a la vez suman dos fallos, no uno", async () => {
      await Promise.all([fail(1), fail(1)]);
      const { rows } = await db.query(`SELECT refresh_failures FROM user_tiktok_videos WHERE id = 1`);
      expect(rows[0]).toEqual({ refresh_failures: 2 });
    });

    it("vídeo que no existe: NULL", async () => {
      expect(await fail(99)).toBeNull();
    });
  });

  describe("chat_timer_claim", () => {
    it("el primer timer de una plataforma siempre gana y pone a 0 los mensajes", async () => {
      await db.exec(`INSERT INTO app_settings VALUES ('chat_timers:kick:mensajes', '{"n": 3}', 1)`);
      expect(await claim("kick", 1, 10_000)).toBe(true);
      expect(await setting("chat_timers:kick")).toEqual({ sentAt: 10_000, index: 1 });
      expect(await setting("chat_timers:kick:mensajes")).toEqual({ n: 0 });
    });

    it("dos reclamos del mismo turno: solo gana uno", async () => {
      await db.exec(`INSERT INTO app_settings VALUES ('chat_timers:kick', '{"sentAt": 1000, "index": 4}', 1000)`);
      const results = await Promise.all([claim("kick", 5, 1000 + GAP), claim("kick", 5, 1000 + GAP + 3)]);
      expect(results.filter(Boolean)).toHaveLength(1);
      expect((await setting("chat_timers:kick"))?.index).toBe(5);
    });

    it("antes del hueco no toca y no cambia nada; justo en el hueco sí", async () => {
      await db.exec(`
        INSERT INTO app_settings VALUES ('chat_timers:twitch', '{"sentAt": 1000, "index": 2}', 1000),
                                        ('chat_timers:twitch:mensajes', '{"n": 3}', 1000)`);
      expect(await claim("twitch", 3, 1000 + GAP - 1)).toBe(false);
      expect(await setting("chat_timers:twitch")).toEqual({ sentAt: 1000, index: 2 });
      expect(await setting("chat_timers:twitch:mensajes")).toEqual({ n: 3 });

      expect(await claim("twitch", 3, 1000 + GAP)).toBe(true);
      expect(await setting("chat_timers:twitch")).toEqual({ sentAt: 1000 + GAP, index: 3 });
      expect(await setting("chat_timers:twitch:mensajes")).toEqual({ n: 0 });
    });

    it("cada plataforma lleva su turno", async () => {
      expect(await claim("kick", 1, 5000)).toBe(true);
      expect(await claim("twitch", 1, 5000)).toBe(true);
      expect(await claim("kick", 2, 5010)).toBe(false);
    });

    it("un sentAt raro cuenta como 0 (como Number(...) || 0 en el back)", async () => {
      await db.exec(`INSERT INTO app_settings VALUES ('chat_timers:kick', '{"sentAt": "x", "index": 0}', 1)`);
      expect(await claim("kick", 1, 5000)).toBe(true);
    });

    it("sin plataforma lanza", async () => {
      await expect(claim("", 1, 5000)).rejects.toThrow(/INVALID_PLATFORM/);
    });
  });
});
