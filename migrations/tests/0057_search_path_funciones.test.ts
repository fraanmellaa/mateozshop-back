import { beforeEach, describe, expect, it } from "vitest";

import { memoryDb, migration } from "./helpers";

describe("0057 · search_path fijo", () => {
  let db: ReturnType<typeof memoryDb>;

  const config = async (name: string) =>
    (await db.query<{ c: string[] | null }>("SELECT proconfig c FROM pg_proc WHERE proname = $1", [name])).rows.map((r) => r.c);

  beforeEach(async () => {
    db = memoryDb();
    await db.exec(`
      CREATE FUNCTION ad_month(ts integer) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT 'x' $$;
      CREATE FUNCTION fair_hash(p text) RETURNS text LANGUAGE sql AS $$ SELECT encode(sha256(convert_to(p, 'UTF8')), 'hex') $$;
      CREATE FUNCTION otra(p text) RETURNS text LANGUAGE sql AS $$ SELECT p $$;
    `);
  });

  it("se lo pone a las de la lista, sin tocar las demás, y se puede repetir", async () => {
    await db.exec(migration("0057_search_path_funciones.sql"));
    await db.exec(migration("0057_search_path_funciones.sql"));
    expect(await config("ad_month")).toEqual([["search_path=public, pg_temp"]]);
    expect(await config("fair_hash")).toEqual([["search_path=public, pg_temp"]]);
    expect(await config("otra")).toEqual([null]);
    // Siguen funcionando igual.
    const r = await db.query<{ h: string }>("SELECT fair_hash('a') h");
    expect(r.rows[0].h).toBe("ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb");
  });
});
