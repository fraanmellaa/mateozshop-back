import { beforeEach, describe, expect, it } from "vitest";

import { memoryDb, migration } from "./helpers";

// Lo mínimo de las cajas (0017/0024): open_loot_box se sustituye por una versión
// corta que registra la apertura como la de verdad (objeto → pendiente).
const BASE = `
CREATE TABLE loot_boxes (id integer PRIMARY KEY, name text, price integer, is_active boolean DEFAULT true);
CREATE TABLE loot_box_prizes (
  id integer PRIMARY KEY, box_id integer, name text, rarity text, kind text, is_active boolean DEFAULT true,
  stock integer, fallback_points integer
);
CREATE TABLE loot_box_openings (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, user_id integer, box_id integer, prize_id integer,
  prize_name text, kind text, status text, fallback boolean NOT NULL DEFAULT false
);
CREATE FUNCTION open_loot_box(p_user_id integer, p_box_id integer, p_prize_id integer, p_fair jsonb)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE pr loot_box_prizes%ROWTYPE; v_id bigint; v_fallback boolean;
BEGIN
  SELECT * INTO pr FROM loot_box_prizes WHERE id = p_prize_id;
  v_fallback := pr.stock IS NOT NULL AND pr.stock <= 0;
  INSERT INTO loot_box_openings (user_id, box_id, prize_id, prize_name, kind, status, fallback)
  VALUES (p_user_id, p_box_id, p_prize_id, pr.name, CASE WHEN v_fallback THEN 'points' ELSE pr.kind END,
          CASE WHEN v_fallback THEN 'completed' ELSE 'pending' END, v_fallback)
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('opening_id', v_id, 'prize_id', pr.id, 'prize_name', pr.name, 'kind', pr.kind,
    'fallback', v_fallback, 'status', 'pending', 'balance', 0, 'points_awarded', 0);
END $$;
INSERT INTO loot_boxes VALUES (1, 'Caja', 100, true);
INSERT INTO loot_box_prizes (id, box_id, name, rarity, kind) VALUES
  (10, 1, 'Dorado', 'legendary', 'item'), (11, 1, '50 puntos', 'common', 'points');
`;

describe("0062 · Dorados", () => {
  let db: ReturnType<typeof memoryDb>;
  const one = async <T>(sql: string, params: unknown[] = []) => (await db.query<{ r: T }>(sql, params)).rows[0].r;
  const FAIR = `'{"server_seed_hash":"h","client_seed":"c","nonce":1}'::jsonb`;

  beforeEach(async () => {
    db = memoryDb();
    await db.exec(BASE);
    await db.exec(migration("0062_dorados.sql"));
    await db.exec(migration("0062_dorados.sql")); // se puede aplicar dos veces
    await db.exec(`
      UPDATE loot_box_prizes SET golden = true WHERE id = 10;
      INSERT INTO golden_knives (id, name, finish, wear, weight, units, created_at, updated_at) VALUES
        (1, 'Navaja', 'Safari Mesh', 'Casi nuevo', 99.9, 2, 0, 0),
        (2, 'Karambit', 'Doppler', NULL, 0.0001, 0, 0, 0);
    `);
  });

  it("apunta el cuchillo en la apertura y gasta una unidad", async () => {
    const r = await one<{ prize_name: string; needs_purchase: boolean; knife: { id: number } }>(
      `SELECT open_loot_box_golden(7, 1, 10, ${FAIR}, 1) r`
    );
    expect(r.prize_name).toBe("Navaja | Safari Mesh (Casi nuevo)"); // con desgaste puesto a mano
    expect(r.needs_purchase).toBe(false);
    expect(Number(r.knife.id)).toBe(1);
    const row = (await db.query<{ prize_name: string; golden_knife_id: string; needs_purchase: boolean; status: string }>(
      "SELECT prize_name, golden_knife_id::text, needs_purchase, status FROM loot_box_openings"
    )).rows[0];
    expect(row).toEqual({ prize_name: "Navaja | Safari Mesh (Casi nuevo)", golden_knife_id: "1", needs_purchase: false, status: "pending" });
    expect(await one<number>("SELECT units r FROM golden_knives WHERE id = 1")).toBe(1);
  });

  it("un cuchillo sin unidades se da igual, marcado para comprar", async () => {
    const r = await one<{ prize_name: string; needs_purchase: boolean }>(`SELECT open_loot_box_golden(7, 1, 10, ${FAIR}, 2) r`);
    expect(r).toMatchObject({ prize_name: "Karambit | Doppler", needs_purchase: true });
    expect(await one<number>("SELECT units r FROM golden_knives WHERE id = 2")).toBe(0);
  });

  it("no abre con un cuchillo desactivado ni con un premio que no es el dorado", async () => {
    await db.exec("UPDATE golden_knives SET is_active = false WHERE id = 1");
    await expect(one(`SELECT open_loot_box_golden(7, 1, 10, ${FAIR}, 1) r`)).rejects.toThrow(/KNIFE_UNAVAILABLE/);
    await expect(one(`SELECT open_loot_box_golden(7, 1, 11, ${FAIR}, 2) r`)).rejects.toThrow(/PRIZE_NOT_GOLDEN/);
    expect(await one<number>("SELECT count(*)::int r FROM loot_box_openings")).toBe(0);
  });

  it("la lista inicial entra una sola vez y suma 100 %", async () => {
    await db.exec("DELETE FROM golden_knives");
    await db.exec(migration("0062b_dorados_lista_inicial.sql"));
    await db.exec(migration("0062b_dorados_lista_inicial.sql"));
    expect(await one<number>("SELECT count(*)::int r FROM golden_knives")).toBe(22);
    expect(Number(await one<string>("SELECT round(sum(weight), 6)::text r FROM golden_knives"))).toBeCloseTo(100, 4);
    expect(await one<number>("SELECT count(*)::int r FROM golden_knives WHERE units <> 0 OR image NOT LIKE 'https://%'")).toBe(0);
  });

  it("el peso tiene que ser mayor que 0", async () => {
    await expect(
      db.exec("INSERT INTO golden_knives (name, weight, created_at, updated_at) VALUES ('Gut', 0, 0, 0)")
    ).rejects.toThrow();
  });
});
