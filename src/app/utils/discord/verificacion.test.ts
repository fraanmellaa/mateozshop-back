import { createHmac } from "crypto";
import { beforeEach, describe, expect, it } from "vitest";

import { hashIp, readVerifyToken } from "./verificacion";

const KEY = "clave-de-prueba-del-bot-123";
// Igual que el bot (src/verificacion.js en mateoz-discord-bot).
const botToken = (discordId: string, roleId: string, exp: number, key = KEY) => {
  const payload = `${discordId}.${roleId}.${exp}`;
  return `${payload}.${createHmac("sha256", key).update(`verificar:${payload}`).digest("base64url").slice(0, 32)}`;
};

describe("token de verificación de Discord", () => {
  beforeEach(() => {
    process.env.DISCORD_BOT_KEY = KEY;
  });

  it("acepta el token del bot y devuelve sus datos", () => {
    const t = botToken("123456789012345678", "987654321098765432", 2_000_000_000);
    expect(readVerifyToken(t, 1_900_000_000)).toEqual({ discordId: "123456789012345678", roleId: "987654321098765432", expires: 2_000_000_000 });
  });

  it("rechaza caducado, firma de otra clave, datos cambiados y basura", () => {
    expect(readVerifyToken(botToken("123456789012345678", "987654321098765432", 1_000_000_000), 1_900_000_000)).toBeNull();
    expect(readVerifyToken(botToken("123456789012345678", "987654321098765432", 2_000_000_000, "otra-clave-cualquiera-xx"), 1_900_000_000)).toBeNull();
    const t = botToken("123456789012345678", "987654321098765432", 2_000_000_000);
    expect(readVerifyToken(t.replace("123456789012345678", "123456789012345679"), 1_900_000_000)).toBeNull();
    expect(readVerifyToken("hola", 1_900_000_000)).toBeNull();
    expect(readVerifyToken(null, 1_900_000_000)).toBeNull();
  });

  it("sin clave del bot no valida nada", () => {
    const t = botToken("123456789012345678", "987654321098765432", 2_000_000_000);
    process.env.DISCORD_BOT_KEY = "";
    expect(readVerifyToken(t, 1_900_000_000)).toBeNull();
  });

  it("el hash de la IP no contiene la IP y es estable", () => {
    expect(hashIp("1.2.3.4")).toBe(hashIp("1.2.3.4"));
    expect(hashIp("1.2.3.4")).not.toContain("1.2.3.4");
    expect(hashIp("1.2.3.4")).not.toBe(hashIp("1.2.3.5"));
  });
});
