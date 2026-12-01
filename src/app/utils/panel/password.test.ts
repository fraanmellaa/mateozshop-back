import { describe, expect, it } from "vitest";

import { hashPassword, verifyPassword } from "./password";

describe("contraseñas de los mods", () => {
  it("no guarda la contraseña en claro y cada hash lleva su sal", async () => {
    const password = "una-clave-larga-de-mod";
    const [a, b] = await Promise.all([hashPassword(password), hashPassword(password)]);
    expect(a).toMatch(/^scrypt\$16384\$8\$1\$[\w-]+\$[\w-]+$/);
    expect(a).not.toContain(password);
    expect(a).not.toBe(b);
    expect(await verifyPassword(password, a)).toBe(true);
    expect(await verifyPassword(password, b)).toBe(true);
  });

  it("rechaza otra contraseña y los hashes que no son suyos", async () => {
    const hash = await hashPassword("una-clave-larga-de-mod");
    expect(await verifyPassword("una-clave-larga-de-moD", hash)).toBe(false);
    expect(await verifyPassword("", hash)).toBe(false);
    expect(await verifyPassword("x", "una-clave-larga-de-mod")).toBe(false);
    expect(await verifyPassword("x", null)).toBe(false);
    expect(await verifyPassword("x", "scrypt$0$8$1$AAAA$AAAA")).toBe(false);
  });
});
