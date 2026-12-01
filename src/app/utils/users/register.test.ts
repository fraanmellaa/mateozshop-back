import { describe, expect, it } from "vitest";

import { defaultDiscordAvatar, storedEmail } from "./register";

describe("alta con Discord sin email ni avatar", () => {
  it("guarda el email válido en minúsculas y, si no hay o no vale, uno que no existe y no choca", () => {
    expect(storedEmail(" Ana@Example.com ", "123456789012345678")).toBe("ana@example.com");
    expect(storedEmail(null, "123456789012345678")).toBe("discord-123456789012345678@discord.invalid");
    expect(storedEmail("no-es-un-email", "42424242")).toBe("discord-42424242@discord.invalid");
  });

  it("sin avatar usa el de Discord por defecto", () => {
    expect(defaultDiscordAvatar("123456789012345678")).toMatch(/^https:\/\/cdn\.discordapp\.com\/embed\/avatars\/[0-5]\.png$/);
  });
});
