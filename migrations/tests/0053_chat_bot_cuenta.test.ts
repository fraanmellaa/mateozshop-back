import { describe, expect, it } from "vitest";

import { memoryDb, migration } from "./helpers";

const NOW = "extract(epoch FROM now())::integer";

describe("0053 · cuenta del bot y avisos", () => {
  const setup = async () => {
    const db = memoryDb();
    await db.exec(migration("0053_chat_bot_cuenta.sql"));
    await db.exec(migration("0053_chat_bot_cuenta.sql")); // se puede aplicar dos veces
    const one = async <T>(sql: string, params: unknown[] = []) => (await db.query<{ r: T }>(sql, params)).rows[0].r;
    return { db, one };
  };

  it("un mismo estado solo se avisa una vez", async () => {
    const { db, one } = await setup();
    const claim = (key: string) => one<boolean>("SELECT chat_bot_aviso_claim($1) r", [key]);
    expect(await claim("bono:12:cerrada")).toBe(true);
    expect(await claim("bono:12:cerrada")).toBe(false);
    expect(await claim("bono:12:resultado")).toBe(true); // otro estado de la misma
    expect(await claim("apuesta:12:cerrada")).toBe(true); // otra predicción con el mismo número
    await expect(claim("")).rejects.toThrow(/INVALID_NOTICE/);

    // Las claves de hace más de un mes se tiran.
    await db.exec(`UPDATE chat_bot_avisos SET creado_en = ${NOW} - 40 * 86400 WHERE clave = 'bono:12:cerrada'`);
    await claim("bono:13:abierta");
    expect(await one<number>("SELECT count(*)::integer r FROM chat_bot_avisos")).toBe(3);
  });

  it("lluvias: una cada 30 segundos; las que llegan mientras tanto salen juntas", async () => {
    const { db, one } = await setup();
    const rain = (points: number) => one<{ send: number; wait: number }>("SELECT chat_bot_rain($1) r", [points]);

    expect(await rain(0)).toEqual({ send: 0, wait: 0 }); // nada pendiente
    expect(await rain(50)).toEqual({ send: 50, wait: 0 }); // la primera sale al momento

    const second = await rain(200);
    expect(second.send).toBe(0);
    expect(second.wait).toBeGreaterThan(25);
    expect(second.wait).toBeLessThanOrEqual(30);
    expect((await rain(20)).send).toBe(0);
    expect((await rain(0)).send).toBe(0); // aún no toca

    // Pasados los 30 segundos, las dos pendientes salen en un solo aviso.
    await db.exec(`UPDATE chat_bot_lluvia SET enviado_en = ${NOW} - 31`);
    expect(await rain(0)).toEqual({ send: 220, wait: 0 });
    expect(await rain(0)).toEqual({ send: 0, wait: 0 }); // solo una llamada se las lleva
    await expect(rain(-1)).rejects.toThrow(/INVALID_RAIN/);
  });

  it("los tokens del bot: una cuenta por plataforma", async () => {
    const { db } = await setup();
    await db.exec("INSERT INTO chat_bot_tokens (plataforma, user_id, nombre, access_token) VALUES ('kick', '77', 'mateozshop', 'a')");
    await expect(
      db.exec("INSERT INTO chat_bot_tokens (plataforma, user_id, access_token) VALUES ('kick', '78', 'b')")
    ).rejects.toThrow(/duplicate|pkey/);
    await expect(
      db.exec("INSERT INTO chat_bot_tokens (plataforma, user_id, access_token) VALUES ('youtube', '1', 'c')")
    ).rejects.toThrow(/check/i);
  });
});
