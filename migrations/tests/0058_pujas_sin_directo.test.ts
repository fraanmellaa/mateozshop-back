import { beforeEach, describe, expect, it } from "vitest";

import { memoryDb, migration } from "./helpers";

const SCHEMA = `
CREATE TABLE products (id integer PRIMARY KEY);
CREATE TABLE users (id integer PRIMARY KEY);
CREATE TABLE stream_sessions (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, started_at integer NOT NULL, ended_at integer, day date NOT NULL);
CREATE FUNCTION ad_month(ts integer) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT to_char(to_timestamp(ts) AT TIME ZONE 'Europe/Andorra', 'YYYY-MM')
$$;
`;

describe("0058 · pujas sin directo", () => {
  let db: ReturnType<typeof memoryDb>;
  const state = async (from: number | null, now: number) =>
    (await db.query<{ s: string }>("SELECT vip_product_state($1, $2) s", [from, now])).rows[0].s;

  beforeEach(async () => {
    db = memoryDb();
    await db.exec(SCHEMA);
    await db.exec(migration("0058_pujas_sin_directo.sql"));
    await db.exec(migration("0058_pujas_sin_directo.sql")); // se puede aplicar dos veces
  });

  it("un premio VIP está abierto desde su fecha hasta final de mes, haya directo o no", async () => {
    const opens = Date.UTC(2026, 11, 10, 18) / 1000; // 10 dic
    expect(await state(null, opens)).toBe("no_date");
    expect(await state(opens, opens - 60)).toBe("upcoming");
    expect(await state(opens, opens + 3600)).toBe("open"); // sin ningún directo
    expect(await state(opens, Date.UTC(2026, 11, 28) / 1000)).toBe("open");
    expect(await state(opens, Date.UTC(2027, 0, 2) / 1000)).toBe("missed");
  });

  it("place_bid ya no pide directo", async () => {
    const body = (await db.query<{ src: string }>("SELECT prosrc src FROM pg_proc WHERE proname = 'place_bid'")).rows[0].src;
    expect(body).not.toContain("STREAM_OFFLINE");
    expect(body).toContain("MAX_OPEN_AUCTIONS");
  });
});
