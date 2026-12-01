import { describe, expect, it } from "vitest";

import { memoryDb, migration } from "./helpers";

const NOW = "extract(epoch FROM now())::integer";

describe("0050 · chat_outbox_claim", () => {
  it("agrupa las respuestas y deja pasar 5 segundos entre mensaje y mensaje", async () => {
    const db = memoryDb();
    await db.exec(migration("0050_chat_bot.sql"));
    await db.exec(migration("0050_chat_bot.sql")); // se puede aplicar dos veces
    const claim = async (platform: string) =>
      (await db.query<{ r: { texts: string[]; wait: number } }>("SELECT chat_outbox_claim($1) r", [platform])).rows[0].r;
    const queue = (platform: string, text: string, age = 0) =>
      db.query(`INSERT INTO chat_outbox (platform, text, created_at) VALUES ($1, $2, ${NOW} - $3)`, [platform, text, age]);

    expect(await claim("kick")).toEqual({ texts: [], wait: 0 });

    await queue("kick", "@ana 500 a la A");
    await queue("kick", "@pepe 1.000 a la C");
    await queue("twitch", "@luis 200 a la B");
    await queue("kick", "respuesta de hace dos minutos", 120);
    // Se lleva las dos de Kick, en orden; la vieja se tira; la de Twitch no se toca.
    expect(await claim("kick")).toEqual({ texts: ["@ana 500 a la A", "@pepe 1.000 a la C"], wait: 0 });

    // Otra respuesta justo después: toca esperar.
    await queue("kick", "@eva vincula tu cuenta");
    const soon = await claim("kick");
    expect(soon.texts).toEqual([]);
    expect(soon.wait).toBeGreaterThan(0);
    expect(soon.wait).toBeLessThanOrEqual(5);

    // Pasados los 5 segundos, sale.
    await db.exec(`UPDATE chat_bot_state SET last_sent_at = ${NOW} - 6 WHERE platform = 'kick'`);
    expect(await claim("kick")).toEqual({ texts: ["@eva vincula tu cuenta"], wait: 0 });

    expect(await claim("twitch")).toEqual({ texts: ["@luis 200 a la B"], wait: 0 });
    await expect(claim("youtube")).rejects.toThrow(/INVALID_PLATFORM/);
  });
});
