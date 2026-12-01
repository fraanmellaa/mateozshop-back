import { describe, expect, it } from "vitest";

import { memoryDb, migration } from "./helpers";

describe("0060 · compra de tickets justo al cierre", () => {
  it("comprueba el final con la hora real tras bloquear el sorteo, y se puede aplicar dos veces", async () => {
    const db = memoryDb();
    await db.exec(`
      CREATE TABLE giveaways (id integer PRIMARY KEY, start_at integer, end_at integer, is_closed boolean, winner integer, cost integer);
      CREATE TABLE users (id integer PRIMARY KEY);
      CREATE TABLE giveaways_entries (id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY, giveaway_id integer, user_id integer);
    `);
    await db.exec(migration("0060_sorteos_compra_al_cierre.sql"));
    await db.exec(migration("0060_sorteos_compra_al_cierre.sql"));
    const src = (await db.query<{ s: string }>("SELECT prosrc s FROM pg_proc WHERE proname = 'buy_giveaway_ticket'")).rows[0].s;
    const lock = src.indexOf("FOR UPDATE");
    const clock = src.indexOf("clock_timestamp()");
    expect(lock).toBeGreaterThan(0);
    expect(clock).toBeGreaterThan(lock);
    expect(src.indexOf("v_now >= g.end_at")).toBeGreaterThan(clock);
  });
});
