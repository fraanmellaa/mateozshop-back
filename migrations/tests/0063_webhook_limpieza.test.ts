import { beforeEach, describe, expect, it } from "vitest";

import { memoryDb, migration } from "./helpers";

const BASE = `
CREATE TABLE webhook_events (
  platform text NOT NULL, event_id text NOT NULL, received_at integer NOT NULL,
  PRIMARY KEY (platform, event_id)
);
CREATE INDEX idx_webhook_events_received ON webhook_events (received_at);
`;

describe("0063 claim_webhook_event", () => {
  let db: ReturnType<typeof memoryDb>;

  beforeEach(async () => {
    db = memoryDb();
    await db.exec(BASE);
    await db.exec(migration("0063_webhook_limpieza_por_tandas.sql"));
  });

  const claim = async (id: string) =>
    (await db.query<{ ok: boolean }>(`SELECT claim_webhook_event('kick', '${id}') AS ok`)).rows[0].ok;

  it("sigue deduplicando: la primera vez true, las demás false", async () => {
    expect(await claim("m1")).toBe(true);
    expect(await claim("m1")).toBe(false);
    expect(await claim("m2")).toBe(true);
  });

  it("al limpiar borra como mucho 2.000 viejos por vez y nunca los de hoy", async () => {
    await db.exec(`
      INSERT INTO webhook_events SELECT 'kick', 'viejo' || g, extract(epoch FROM now())::integer - 200000 FROM generate_series(1, 5000) g;
      INSERT INTO webhook_events SELECT 'kick', 'hoy' || g, extract(epoch FROM now())::integer FROM generate_series(1, 50) g;
    `);
    // La limpieza va a suertes (1 de cada 100): se llama hasta que toque.
    let before = 5050;
    for (let i = 0; i < 2000 && before === 5050; i++) {
      await claim(`n${i}`);
      const viejos = Number((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM webhook_events WHERE event_id LIKE 'viejo%'`)).rows[0].n);
      if (viejos < 5000) {
        expect(viejos).toBe(3000);
        before = viejos;
      }
    }
    expect(before).toBe(3000);
    expect(Number((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM webhook_events WHERE event_id LIKE 'hoy%'`)).rows[0].n)).toBe(50);
  });
});
