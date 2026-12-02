import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/utils/bonuses", () => ({ getActiveBonuses: async () => [] }));

import { twitchSafeText } from "./send";
import { TEXT_COMMANDS, type TextCommandKey, textCommandText } from "./textCommands";

/** Una web escrita sin https:// delante (no sería clicable en el chat). */
const BARE_DOMAIN = /(?<![\w/.@-])(?:[a-z0-9-]+\.)+(?:com|gg|es|tv|be|net|io)\b/i;

describe("enlaces del bot", () => {
  it("todos los comandos y timers llevan los enlaces con https://", () => {
    for (const key of Object.keys(TEXT_COMMANDS) as TextCommandKey[]) {
      for (const platform of ["kick", "twitch"] as const) {
        for (const withName of [false, true]) {
          const text = textCommandText(key, platform, { withName, who: "ana" });
          expect(text, `${key} ${platform}`).not.toMatch(BARE_DOMAIN);
        }
      }
    }
  });

  it("en el código del chat no hay ninguna web escrita sin https:// (fuera de comentarios y de las reglas del filtro)", () => {
    const dir = __dirname;
    for (const file of readdirSync(dir).filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))) {
      readFileSync(join(dir, file), "utf8")
        .split(/\r?\n/)
        .forEach((line, index) => {
          const code = line.trim();
          if (code.startsWith("//") || code.startsWith("*") || code.startsWith("/*")) return;
          // Solo lo que va entre comillas (textos), no las expresiones regulares del filtro.
          for (const literal of code.match(/"[^"]*"|`[^`]*`/g) ?? []) {
            expect(literal, `${file}:${index + 1}`).not.toMatch(BARE_DOMAIN);
          }
        });
    }
  });

  it("el filtro de Twitch deja las webs permitidas con https:// y quita las demás", () => {
    const own = { enlacesPropios: true };
    for (const url of [
      "https://mateoz.com/bonos#casino-barcelona",
      "https://mateoz.com/tts",
      "https://discord.gg/mateoz",
      "https://juegoseguro.es",
      "https://www.instagram.com/mateozfn/",
      "https://open.spotify.com/playlist/4DMHylmW1jzrNlyAgJLLno",
    ]) {
      expect(twitchSafeText(`mira ${url} ya`, own), url).toBe(`mira ${url} ya`);
    }
    expect(twitchSafeText("mira https://stake.com/x y https://discord.gg/otro ya", own)).toBe("mira y ya");
  });
});
